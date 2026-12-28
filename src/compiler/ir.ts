import type { Ty } from './ast';

/**
 * IR en forma SSA: cada instrucción define un valor una sola vez y los
 * argumentos son referencias directas a las instrucciones que los producen.
 */
export interface Instr {
  id: number;
  op: string;
  ty: Ty;
  args: Instr[];
  imm?: number;
  /** Nombre de función, global o import del anfitrión. */
  name?: string;
  line: number;
}
export type Term =
  | { k: 'br'; to: Block }
  | { k: 'if'; cond: Instr; then: Block; else: Block; line: number }
  | { k: 'ret'; value?: Instr };

export interface Block {
  id: number;
  phis: Instr[]; // los args van en paralelo con preds
  body: Instr[];
  preds: Block[];
  term: Term;
}
export interface Func { name: string; params: Instr[]; ret: Ty; blocks: Block[]; nextId: number; nextBlock: number }
export interface Global { name: string; ty: Ty; mut: boolean; line: number }
export interface Module { fns: Map<string, Func>; globals: Global[]; strings: string[] }

export const isFloat = (t: Ty) => t === 'float';

export const succs = (b: Block): Block[] =>
  b.term.k === 'br' ? [b.term.to] : b.term.k === 'if' ? (b.term.then === b.term.else ? [b.term.then] : [b.term.then, b.term.else]) : [];

/** Imports del anfitrión que dependen solo de sus argumentos. */
export const PURE_HOST = new Set(['sin', 'cos', 'tan', 'exp', 'log', 'atan2', 'pow']);

const PURE = new Set([
  'const', 'add', 'sub', 'mul', 'div', 'and', 'or', 'xor', 'shl', 'shr', 'eq', 'ne', 'lt', 'le', 'gt', 'ge',
  'neg', 'sqrt', 'abs', 'floor', 'ceil', 'min', 'max', 'i2f', 'f2i', 'select', 'len', 'phi', 'param',
]);
/** Sin efectos y sin trampas posibles: se puede mover, duplicar o borrar. */
export function isPure(i: Instr): boolean {
  if ((i.op === 'div' || i.op === 'rem') && !isFloat(i.ty)) {
    const d = i.args[1];
    return d.op === 'const' && d.imm !== 0 && d.imm !== -1;
  }
  return PURE.has(i.op) || (i.op === 'host' && PURE_HOST.has(i.name!));
}
/** Se puede borrar si nadie usa su resultado. Las trampas son observables y no se borran. */
export const isRemovable = (i: Instr) => isPure(i) || i.op === 'load' || i.op === 'gget';

export function uses(fn: Func): Map<Instr, number> {
  const n = new Map<Instr, number>();
  const hit = (i: Instr) => n.set(i, (n.get(i) ?? 0) + 1);
  for (const b of fn.blocks) {
    for (const i of b.phis) i.args.forEach(hit);
    for (const i of b.body) i.args.forEach(hit);
    if (b.term.k === 'if') hit(b.term.cond);
    if (b.term.k === 'ret' && b.term.value) hit(b.term.value);
  }
  return n;
}

/** Aplica sustituciones encadenadas (a→b→c) a todos los operandos. */
export function substitute(fn: Func, map: Map<Instr, Instr>): void {
  if (!map.size) return;
  const r = (i: Instr): Instr => { while (map.has(i)) i = map.get(i)!; return i; };
  for (const b of fn.blocks) {
    b.phis = b.phis.filter((i) => !map.has(i));
    b.body = b.body.filter((i) => !map.has(i));
    for (const i of b.phis) i.args = i.args.map(r);
    for (const i of b.body) i.args = i.args.map(r);
    if (b.term.k === 'if') b.term.cond = r(b.term.cond);
    if (b.term.k === 'ret' && b.term.value) b.term.value = r(b.term.value);
  }
}

/** Postorden inverso desde la entrada. Elimina de paso los bloques inalcanzables. */
export function prune(fn: Func): void {
  const seen = new Set<Block>([fn.blocks[0]]);
  const post: Block[] = [];
  const stack: [Block, Block[]][] = [[fn.blocks[0], succs(fn.blocks[0]).reverse()]];
  while (stack.length) {
    const [b, rest] = stack[stack.length - 1];
    const next = rest.pop();
    if (!next) { post.push(b); stack.pop(); }
    else if (!seen.has(next)) { seen.add(next); stack.push([next, succs(next).reverse()]); }
  }
  for (const b of post) {
    if (b.preds.every((p) => seen.has(p))) continue;
    const keep = b.preds.map((p) => seen.has(p));
    for (const phi of b.phis) phi.args = phi.args.filter((_, i) => keep[i]);
    b.preds = b.preds.filter((_, i) => keep[i]);
  }
  fn.blocks = post.reverse();
}

export interface Dom { idom: Map<Block, Block>; rpo: Map<Block, number>; kids: Map<Block, Block[]>; dominates(a: Block, b: Block): boolean }

/** Árbol de dominadores (Cooper, Harvey y Kennedy). Requiere bloques en postorden inverso. */
export function dominators(fn: Func): Dom {
  const rpo = new Map(fn.blocks.map((b, i) => [b, i]));
  const entry = fn.blocks[0];
  const idom = new Map<Block, Block>([[entry, entry]]);
  for (let changed = true; changed;) {
    changed = false;
    for (const b of fn.blocks.slice(1)) {
      let d: Block | undefined;
      for (const p of b.preds) {
        if (!idom.has(p)) continue;
        if (!d) { d = p; continue; }
        let x = p;
        while (x !== d) {
          while (rpo.get(x)! > rpo.get(d)!) x = idom.get(x)!;
          while (rpo.get(d)! > rpo.get(x)!) d = idom.get(d)!;
        }
      }
      if (idom.get(b) !== d) { idom.set(b, d!); changed = true; }
    }
  }
  const kids = new Map<Block, Block[]>(fn.blocks.map((b) => [b, []]));
  for (const b of fn.blocks.slice(1)) kids.get(idom.get(b)!)!.push(b);
  return {
    idom, rpo, kids,
    dominates(a, b) {
      while (rpo.get(b)! > rpo.get(a)!) b = idom.get(b)!;
      return a === b;
    },
  };
}

/** Comprueba los invariantes de SSA. Los tests lo ejecutan después de cada pase. */
export function verify(fn: Func): void {
  const fail = (m: string) => { throw new Error(`IR inválida en ${fn.name}: ${m}\n${print(fn)}`); };
  const dom = dominators(fn);
  const def = new Map<Instr, [Block, number]>();
  for (const p of fn.params) def.set(p, [fn.blocks[0], -2]);
  for (const b of fn.blocks) {
    b.phis.forEach((i) => def.set(i, [b, -1]));
    b.body.forEach((i, n) => { if (def.has(i)) fail(`v${i.id} definida dos veces`); def.set(i, [b, n]); });
  }
  for (const b of fn.blocks) {
    for (const s of succs(b)) if (!s.preds.includes(b)) fail(`b${b.id}→b${s.id} sin arista inversa`);
    for (const p of b.preds) if (!succs(p).includes(b)) fail(`b${b.id} cree tener predecesor b${p.id}`);
    const check = (i: Instr, at: Block, n: number) => {
      const d = def.get(i);
      if (!d) return fail(`se usa v${i.id} (${i.op}) sin definir en b${at.id}`);
      if (d[0] === at ? d[1] >= n : !dom.dominates(d[0], at)) fail(`v${i.id} no domina su uso en b${at.id}`);
    };
    for (const phi of b.phis) {
      if (phi.args.length !== b.preds.length) fail(`phi v${phi.id} con aridad incorrecta`);
      phi.args.forEach((a, k) => check(a, b.preds[k], Infinity));
    }
    b.body.forEach((i, n) => i.args.forEach((a) => check(a, b, n)));
    if (b.term.k === 'if') check(b.term.cond, b, Infinity);
    if (b.term.k === 'ret' && b.term.value) check(b.term.value, b, Infinity);
  }
}

// ── Texto ──────────────────────────────────────────────────────────────────

const ref = (i: Instr) => (i.op === 'const' ? fmtConst(i) : `v${i.id}`);
function fmtConst(i: Instr): string {
  if (i.ty === 'bool') return i.imm ? 'true' : 'false';
  if (i.ty === 'float') return Number.isInteger(i.imm) ? `${i.imm}.0` : String(+i.imm!.toPrecision(7));
  return String(i.imm);
}
export function show(i: Instr, preds?: Block[]): string {
  if (i.op === 'phi') return `v${i.id} = phi ${i.args.map((a, k) => `b${preds?.[k]?.id ?? '?'}:${ref(a)}`).join(' ')}`;
  const what = i.op === 'host' || i.op === 'call' ? `${i.op} ${i.name}` : i.op === 'gget' || i.op === 'gset' ? `${i.op} ${i.name}` : i.op === 'param' ? `param ${i.imm}` : i.op;
  const rhs = `${what} ${i.args.map(ref).join(', ')}`.trim();
  return i.ty === 'void' ? rhs : `v${i.id} = ${rhs}`;
}
export function showTerm(t: Term): string {
  if (t.k === 'br') return `→ b${t.to.id}`;
  if (t.k === 'if') return `if ${ref(t.cond)} → b${t.then.id} : b${t.else.id}`;
  return t.value ? `ret ${ref(t.value)}` : 'ret';
}
export const print = (fn: Func): string =>
  fn.blocks.map((b) => [`b${b.id}:`, ...b.phis.map((i) => '  ' + show(i, b.preds)), ...b.body.filter((i) => i.op !== 'const').map((i) => '  ' + show(i)), '  ' + showTerm(b.term)].join('\n')).join('\n');

/** Instrucciones que cuestan algo: las constantes se incrustan en su uso. */
export const cost = (fn: Func) => fn.blocks.reduce((n, b) => n + b.phis.length + b.body.filter((i) => i.op !== 'const').length + (b.term.k === 'if' ? 1 : 0), 0);
