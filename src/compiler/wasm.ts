import type { Ty } from './ast';
import { type Block, dominators, type Func, type Instr, isFloat, isPure, type Module, uses } from './ir';

/**
 * Generador de WebAssembly. Produce una lista de operaciones que se serializa
 * dos veces: a bytes (binary) y a texto (wat). Así lo que se lee es lo que corre.
 */
export type Op = [name: string, ...imm: number[]];

const I32 = 0x7f, F64 = 0x7c;
const vt = (t: Ty) => (isFloat(t) ? F64 : I32);

const CODE: Record<string, number> = {
  unreachable: 0x00, block: 0x02, loop: 0x03, if: 0x04, else: 0x05, end: 0x0b, br: 0x0c, br_if: 0x0d, return: 0x0f, call: 0x10,
  drop: 0x1a, select: 0x1b, 'local.get': 0x20, 'local.set': 0x21, 'local.tee': 0x22, 'global.get': 0x23, 'global.set': 0x24,
  'i32.load': 0x28, 'f64.load': 0x2b, 'i32.store': 0x36, 'f64.store': 0x39, 'memory.size': 0x3f, 'memory.grow': 0x40,
  'i32.const': 0x41, 'f64.const': 0x44, 'i32.eqz': 0x45, 'i32.eq': 0x46, 'i32.ne': 0x47, 'i32.lt_s': 0x48, 'i32.gt_s': 0x4a, 'i32.gt_u': 0x4b,
  'i32.le_s': 0x4c, 'i32.ge_s': 0x4e, 'i32.ge_u': 0x4f, 'f64.eq': 0x61, 'f64.ne': 0x62, 'f64.lt': 0x63, 'f64.gt': 0x64, 'f64.le': 0x65, 'f64.ge': 0x66,
  'i32.add': 0x6a, 'i32.sub': 0x6b, 'i32.mul': 0x6c, 'i32.div_s': 0x6d, 'i32.rem_s': 0x6f, 'i32.and': 0x71, 'i32.or': 0x72, 'i32.xor': 0x73,
  'i32.shl': 0x74, 'i32.shr_s': 0x75, 'i32.shr_u': 0x76, 'f64.abs': 0x99, 'f64.neg': 0x9a, 'f64.ceil': 0x9b, 'f64.floor': 0x9c, 'f64.sqrt': 0x9f,
  'f64.add': 0xa0, 'f64.sub': 0xa1, 'f64.mul': 0xa2, 'f64.div': 0xa3, 'f64.min': 0xa4, 'f64.max': 0xa5, 'f64.convert_i32_s': 0xb7,
};

/** Imports del anfitrión, en orden de índice. */
export const IMPORTS: [name: string, params: Ty[], ret?: Ty][] = [
  ['sin', ['float'], 'float'], ['cos', ['float'], 'float'], ['tan', ['float'], 'float'], ['exp', ['float'], 'float'],
  ['log', ['float'], 'float'], ['atan2', ['float', 'float'], 'float'], ['pow', ['float', 'float'], 'float'],
  ['print_int', ['int']], ['print_float', ['float']], ['print_bool', ['bool']], ['print_str', ['int']], ['print_sp', []], ['print_nl', []],
  ['trap', ['int', 'int']],
];
const importIndex = new Map(IMPORTS.map(([n], i) => [n, i]));
const ALLOC = IMPORTS.length; // primera función propia

export interface Emitted { name: string; params: Ty[]; ret: Ty; locals: Ty[]; ops: Op[]; /** Línea de origen de cada operación. */ origin?: Map<Op, number> }

export function emitFn(fn: Func, mod: Module, fnIndex: Map<string, number>): Emitted {
  const ops: Op[] = [];
  const origin = new Map<Op, number>();
  let line = 0;
  const o = (name: string, ...imm: number[]) => { const op: Op = [name, ...imm]; ops.push(op); origin.set(op, line); };
  const globalIndex = new Map(mod.globals.map((g, i) => [g.name, i + 1])); // el 0 es el tope del heap

  // ── ¿Qué valores viven en la pila y cuáles necesitan una variable local? ──
  const count = uses(fn);
  const useBlock = new Map<Instr, Block>();
  for (const b of fn.blocks) {
    for (const i of b.body) for (const a of i.args) useBlock.set(a, b);
    if (b.term.k === 'if') useBlock.set(b.term.cond, b);
    if (b.term.k === 'ret' && b.term.value) useBlock.set(b.term.value, b);
  }
  for (const b of fn.blocks) for (const phi of b.phis) phi.args.forEach((a, k) => useBlock.set(a, b.preds[k]));

  const onStack = new Set<Instr>();
  const local = new Map<Instr, number>();
  const locals: Ty[] = [];
  const newLocal = (ty: Ty) => fn.params.length + locals.push(ty) - 1;
  fn.params.forEach((p, i) => local.set(p, i));
  for (const b of fn.blocks) {
    for (const phi of b.phis) local.set(phi, newLocal(phi.ty));
    for (const i of b.body) {
      if (i.op === 'const') continue;
      // Un cálculo puro con un solo uso en su bloque se emite justo donde se consume.
      if (isPure(i) && count.get(i) === 1 && useBlock.get(i) === b) onStack.add(i);
      else if (i.ty !== 'void' && count.get(i)) local.set(i, newLocal(i.ty));
    }
  }

  const push = (i: Instr): void => {
    if (i.op === 'const') o(isFloat(i.ty) ? 'f64.const' : 'i32.const', i.imm!);
    else if (onStack.has(i)) compute(i);
    else o('local.get', local.get(i)!);
  };

  const CMP: Record<string, [string, string]> = {
    eq: ['i32.eq', 'f64.eq'], ne: ['i32.ne', 'f64.ne'], lt: ['i32.lt_s', 'f64.lt'], le: ['i32.le_s', 'f64.le'], gt: ['i32.gt_s', 'f64.gt'], ge: ['i32.ge_s', 'f64.ge'],
    div: ['i32.div_s', 'f64.div'], rem: ['i32.rem_s', ''], shr: ['i32.shr_s', ''],
  };
  const address = (arr: Instr, idx: Instr, shift: number) => {
    push(arr); push(idx); o('i32.const', shift); o('i32.shl'); o('i32.add');
  };

  function compute(i: Instr): void {
    const a = i.args;
    line = i.line;
    switch (i.op) {
      case 'select': push(a[1]); push(a[2]); push(a[0]); return o('select');
      case 'eq':
        if (a[1].op === 'const' && a[1].imm === 0 && !isFloat(a[0].ty)) { push(a[0]); return o('i32.eqz'); }
        break;
      case 'len': push(a[0]); return o('i32.load', 2, 0);
      case 'f2i': push(a[0]); return o('i32.trunc_sat_f64_s');
      case 'i2f': push(a[0]); return o('f64.convert_i32_s');
      case 'gget': return o('global.get', globalIndex.get(i.name!)!);
      case 'gset': push(a[0]); return o('global.set', globalIndex.get(i.name!)!);
      case 'check':
        push(a[0]); push(a[1]); o('i32.ge_u'); o('if');
        o('i32.const', 1); o('i32.const', i.line); o('call', importIndex.get('trap')!); o('unreachable');
        return o('end');
      case 'load': {
        const f = isFloat(i.ty);
        address(a[0], a[1], f ? 3 : 2);
        return o(f ? 'f64.load' : 'i32.load', f ? 3 : 2, 8);
      }
      case 'store': {
        const f = isFloat(a[2].ty);
        address(a[0], a[1], f ? 3 : 2);
        push(a[2]);
        return o(f ? 'f64.store' : 'i32.store', f ? 3 : 2, 8);
      }
      case 'new': push(a[0]); o('i32.const', i.ty === '[float]' ? 3 : 2); o('i32.const', i.line); return o('call', ALLOC);
      case 'call': a.forEach(push); return o('call', fnIndex.get(i.name!)!);
      case 'host': a.forEach(push); return o('call', importIndex.get(i.name!)!);
    }
    a.forEach(push);
    line = i.line;
    const f = isFloat(a[0].ty);
    o(CMP[i.op]?.[+f] ?? `${f ? 'f64' : 'i32'}.${i.op}`);
  }

  // ── CFG → control estructurado, según Ramsey, «Beyond Relooper» (ICFP 2022) ──
  const dom = dominators(fn);
  const rpo = (b: Block) => dom.rpo.get(b)!;
  const isBack = (from: Block, to: Block) => rpo(to) <= rpo(from);
  const isLoop = (b: Block) => b.preds.some((p) => isBack(p, b));
  const isMerge = (b: Block) => b.preds.filter((p) => !isBack(p, b)).length > 1;

  /** Construcciones abiertas, de dentro hacia fuera; `br n` apunta a la n-ésima. */
  type Ctx = { k: 'loop' | 'block' | 'if'; b?: Block }[];

  function doTree(b: Block, ctx: Ctx): void {
    const merges = dom.kids.get(b)!.filter(isMerge).sort((x, y) => rpo(y) - rpo(x));
    if (!isLoop(b)) return nodeWithin(b, merges, ctx);
    o('loop');
    nodeWithin(b, merges, [{ k: 'loop', b }, ...ctx]);
    o('end');
  }
  function nodeWithin(b: Block, merges: Block[], ctx: Ctx): void {
    if (merges.length) {
      const [next, ...rest] = merges;
      o('block');
      nodeWithin(b, rest, [{ k: 'block', b: next }, ...ctx]);
      // Un salto al final del bloque que se cierra es redundante.
      if (ops[ops.length - 1][0] === 'br' && ops[ops.length - 1][1] === 0) ops.pop();
      o('end');
      return doTree(next, ctx);
    }
    for (const i of b.body) {
      if (i.op === 'const' || onStack.has(i)) continue;
      if (isPure(i) && !count.get(i)) continue;
      compute(i);
      if (local.has(i)) o('local.set', local.get(i)!);
      else if (i.ty !== 'void') o('drop');
    }
    const t = b.term;
    if (t.k === 'br') return branch(b, t.to, ctx);
    if (t.k === 'ret') { if (t.value) push(t.value); return o('return'); }
    push(t.cond);
    o('if');
    branch(b, t.then, [{ k: 'if' }, ...ctx]);
    const at = ops.length;
    o('else');
    branch(b, t.else, [{ k: 'if' }, ...ctx]);
    if (ops.length === at + 1) ops.pop();
    o('end');
  }
  function branch(from: Block, to: Block, ctx: Ctx): void {
    if (to.phis.length) {
      // Copia paralela: se apilan todos los valores antes de escribir ninguno.
      const k = to.preds.indexOf(from);
      const moves = to.phis.filter((phi) => phi.args[k] !== phi);
      moves.forEach((phi) => push(phi.args[k]));
      moves.reverse().forEach((phi) => o('local.set', local.get(phi)!));
    }
    if (isBack(from, to)) return o('br', ctx.findIndex((c) => c.k === 'loop' && c.b === to));
    if (isMerge(to)) return o('br', ctx.findIndex((c) => c.k === 'block' && c.b === to));
    doTree(to, ctx);
  }
  doTree(fn.blocks[0], []);
  if (ops[ops.length - 1][0] === 'return') ops.pop();
  else if (fn.ret !== 'void') o('unreachable');
  return { name: fn.name, params: fn.params.map((p) => p.ty), ret: fn.ret, locals, ops, origin };
}

/** Reserva lineal: [longitud: i32][relleno: 4][datos]. No libera; el programa entero comparte 64 MiB. */
const allocFn: Emitted = {
  name: '$alloc', params: ['int', 'int', 'int'], ret: 'int', locals: ['int', 'int'],
  ops: [
    // Longitud negativa o mayor que 2^24 (sin signo): no cabe.
    ['local.get', 0], ['i32.const', 1 << 24], ['i32.gt_u'], ['if'],
    ['i32.const', 2], ['local.get', 2], ['call', importIndex.get('trap')!], ['unreachable'], ['end'],
    ['global.get', 0], ['local.tee', 3],
    ['local.get', 0], ['local.get', 1], ['i32.shl'], ['i32.add'], ['i32.const', 15], ['i32.add'], ['i32.const', -8], ['i32.and'], ['local.tee', 4],
    ['i32.const', 65535], ['i32.add'], ['i32.const', 16], ['i32.shr_u'], ['memory.size', 0], ['i32.sub'], ['local.set', 1],
    ['local.get', 1], ['i32.const', 0], ['i32.gt_s'], ['if'],
    ['local.get', 1], ['memory.grow', 0], ['i32.const', -1], ['i32.eq'], ['if'],
    ['i32.const', 2], ['local.get', 2], ['call', importIndex.get('trap')!], ['unreachable'], ['end'], ['end'],
    ['local.get', 4], ['global.set', 0],
    ['local.get', 3], ['local.get', 0], ['i32.store', 2, 0],
    ['local.get', 3],
  ],
};

export function emitModule(mod: Module): Emitted[] {
  const fns = [...mod.fns.values()];
  const index = new Map(fns.map((f, i) => [f.name, ALLOC + 1 + i]));
  return [allocFn, ...fns.map((f) => emitFn(f, mod, index))];
}

// ── Serialización binaria ──────────────────────────────────────────────────

const u = (n: number): number[] => { const out = []; do { const b = n & 0x7f; n >>>= 7; out.push(n ? b | 0x80 : b); } while (n); return out; };
const s = (n: number): number[] => {
  const out = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && b & 0x40)) { out.push(b); return out; }
    out.push(b | 0x80);
  }
};
const f64 = (x: number) => [...new Uint8Array(new Float64Array([x]).buffer)];
const str = (t: string) => { const b = [...new TextEncoder().encode(t)]; return [...u(b.length), ...b]; };
const vec = (items: number[][]) => [...u(items.length), ...items.flat()];
const section = (id: number, body: number[]) => [id, ...u(body.length), ...body];

function encodeOp([name, ...imm]: Op): number[] {
  if (name === 'i32.trunc_sat_f64_s') return [0xfc, 2];
  const code = CODE[name];
  if (code === undefined) throw new Error(`opcode desconocido: ${name}`);
  if (name === 'block' || name === 'loop' || name === 'if') return [code, 0x40];
  if (name === 'i32.const') return [code, ...s(imm[0])];
  if (name === 'f64.const') return [code, ...f64(imm[0])];
  return [code, ...imm.flatMap(u)];
}

export interface Section { name: string; from: number; to: number }

export function encode(fns: Emitted[], mod: Module): { bytes: Uint8Array<ArrayBuffer>; sections: Section[] } {
  const types: string[] = [];
  const typeIndex = (params: Ty[], ret?: Ty) => {
    const key = JSON.stringify([0x60, ...vec(params.map((p) => [vt(p)])), ...vec(ret && ret !== 'void' ? [[vt(ret)]] : [])]);
    const i = types.indexOf(key);
    return i >= 0 ? i : types.push(key) - 1;
  };
  const imports = IMPORTS.map(([n, p, r]) => [...str('env'), ...str(n), 0, ...u(typeIndex(p, r))]);
  const funcs = fns.map((f) => u(typeIndex(f.params, f.ret)));
  const globals = [[I32, 1, 0x41, ...s(8), 0x0b], ...mod.globals.map((g) => (isFloat(g.ty) ? [F64, 1, 0x44, ...f64(0), 0x0b] : [I32, 1, 0x41, 0, 0x0b]))];
  const exports = [[...str('memory'), 2, 0]];
  fns.forEach((f, i) => { if (['$init', 'main', 'frame'].includes(f.name)) exports.push([...str(f.name), 0, ...u(ALLOC + i)]); });
  const scr = mod.globals.findIndex((g) => g.name === 'screen');
  if (scr >= 0) exports.push([...str('screen'), 3, ...u(scr + 1)]);
  const code = fns.map((f) => {
    const body = [...vec(f.locals.map((t) => [1, vt(t)])), ...f.ops.flatMap(encodeOp), 0x0b];
    return [...u(body.length), ...body];
  });

  const out = [0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
  const sections: Section[] = [{ name: 'header', from: 0, to: 8 }];
  const add = (name: string, id: number, body: number[]) => {
    const from = out.length;
    for (const b of section(id, body)) out.push(b);
    sections.push({ name, from, to: out.length });
  };
  add('type', 1, vec(types.map((t) => JSON.parse(t))));
  add('import', 2, vec(imports));
  add('function', 3, vec(funcs));
  add('memory', 5, vec([[1, ...u(2), ...u(1024)]]));
  add('global', 6, vec(globals));
  add('export', 7, vec(exports));
  add('code', 10, vec(code));
  return { bytes: new Uint8Array(out), sections };
}

// ── Texto ──────────────────────────────────────────────────────────────────

export function wat(f: Emitted, fns: Emitted[], mod: Module): { text: string; line: number }[] {
  const ty = (t: Ty) => (isFloat(t) ? 'f64' : 'i32');
  const fname = (i: number) => '$' + (i < ALLOC ? IMPORTS[i][0] : fns[i - ALLOC].name.replace('$', ''));
  const head = `(func $${f.name.replace('$', '')}${f.params.map((p) => ` (param ${ty(p)})`).join('')}${f.ret === 'void' ? '' : ` (result ${ty(f.ret)})`}`;
  const lines = [{ text: head, line: 0 }];
  if (f.locals.length) lines.push({ text: `  (local ${f.locals.map(ty).join(' ')})`, line: 0 });
  let depth = 1;
  for (const op of f.ops) {
    const [name, ...imm] = op;
    if (name === 'end' || name === 'else') depth--;
    let arg = '';
    if (name === 'call') arg = fname(imm[0]);
    else if (name.startsWith('global')) arg = '$' + (imm[0] ? mod.globals[imm[0] - 1].name : 'heap');
    else if (/load|store/.test(name)) arg = imm[1] ? `offset=${imm[1]}` : '';
    else if (!name.startsWith('memory')) arg = imm.join(' ');
    lines.push({ text: '  '.repeat(depth) + (arg ? `${name} ${arg}` : name), line: f.origin?.get(op) ?? 0 });
    if (['block', 'loop', 'if', 'else'].includes(name)) depth++;
  }
  lines[lines.length - 1].text += ')';
  return lines;
}
