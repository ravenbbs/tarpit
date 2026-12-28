import type { Expr, Fn, Program, Stmt, Sym, Ty } from './ast';
import { BUILTINS } from './check';
import { type Block, type Func, type Instr, type Module, prune, substitute } from './ir';

/**
 * AST → SSA directo, sin pasar por variables mutables, con el algoritmo de
 * Braun et al. («Simple and Efficient Construction of SSA Form», 2013).
 */
export function build(prog: Program): Module {
  const mod: Module = { fns: new Map(), globals: [], strings: [] };
  const line0 = { from: 0, to: 0, line: 0 };
  const init: Fn = { ...line0, name: '$init', params: [], ret: 'void', nameFrom: 0, nameTo: 0, body: [] };
  for (const g of prog.globals) {
    mod.globals.push({ name: g.name, ty: g.sym!.ty, mut: g.mut, line: g.line });
    const target: Expr = { k: 'name', name: g.name, sym: g.sym, ty: g.sym!.ty, from: g.from, to: g.to, line: g.line };
    init.body.push({ k: 'assign', target, op: '', value: g.init, from: g.from, to: g.to, line: g.line });
  }
  for (const fn of [init, ...prog.fns]) mod.fns.set(fn.name, buildFn(fn, mod));
  return mod;
}

function buildFn(src: Fn, mod: Module): Func {
  const fn: Func = { name: src.name, params: [], ret: src.ret, blocks: [], nextId: 0, nextBlock: 0 };
  const defs = new Map<Block, Map<Sym, Instr>>();
  const sealed = new Set<Block>();
  const pending = new Map<Block, Map<Sym, Instr>>();
  let line = src.line;

  const newBlock = (): Block => {
    const b: Block = { id: fn.nextBlock++, phis: [], body: [], preds: [], term: { k: 'ret' } };
    fn.blocks.push(b);
    defs.set(b, new Map());
    pending.set(b, new Map());
    return b;
  };
  const make = (op: string, ty: Ty, args: Instr[] = [], extra: Partial<Instr> = {}): Instr => ({ id: fn.nextId++, op, ty, args, line, ...extra });
  const emit = (...a: Parameters<typeof make>): Instr => { const i = make(...a); cur.body.push(i); return i; };
  const num = (v: number, ty: Ty = 'int') => emit('const', ty, [], { imm: v });

  // Lectura y escritura de variables según Braun.
  const write = (s: Sym, v: Instr, b = cur) => { defs.get(b)!.set(s, v); };
  function read(s: Sym, b = cur): Instr {
    const own = defs.get(b)!.get(s);
    if (own) return own;
    let v: Instr;
    if (!sealed.has(b)) {
      v = make('phi', s.ty);
      b.phis.push(v);
      pending.get(b)!.set(s, v);
    } else if (b.preds.length === 1) v = read(s, b.preds[0]);
    else if (!b.preds.length) { v = make('const', s.ty, [], { imm: 0 }); b.body.unshift(v); } // código inalcanzable
    else {
      v = make('phi', s.ty);
      b.phis.push(v);
      write(s, v, b); // rompe el ciclo antes de mirar a los predecesores
      v.args = b.preds.map((p) => read(s, p));
    }
    write(s, v, b);
    return v;
  }
  function seal(b: Block): void {
    for (const [s, phi] of pending.get(b)!) phi.args = b.preds.map((p) => read(s, p));
    sealed.add(b);
  }

  const br = (to: Block) => { cur.term = { k: 'br', to }; to.preds.push(cur); };
  const cond = (c: Instr, a: Block, b: Block) => { cur.term = { k: 'if', cond: c, then: a, else: b, line }; a.preds.push(cur); b.preds.push(cur); };
  /** Tras return, break o continue se sigue en un bloque sin entradas, que luego se poda. */
  const dead = () => { cur = newBlock(); seal(cur); };

  let cur = newBlock();
  seal(cur);
  src.params.forEach((p, i) => {
    const v = make('param', p.ty, [], { imm: i });
    fn.params.push(v);
    write(p.sym!, v);
  });

  const ARITH: Record<string, string> = {
    '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'rem', '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'shr',
    '==': 'eq', '!=': 'ne', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge',
  };

  function value(e: Expr): Instr {
    line = e.line;
    switch (e.k) {
      case 'num': return num(e.value, e.isFloat ? 'float' : 'int');
      case 'bool': return num(+e.value, 'bool');
      case 'str': throw new Error('cadena fuera de print');
      case 'name': return e.sym!.global ? emit('gget', e.sym!.ty, [], { name: e.name }) : read(e.sym!);
      case 'un': {
        const v = value(e.e);
        line = e.line;
        if (e.op === '!') return emit('eq', 'bool', [v, num(0, 'bool')]);
        return e.ty === 'float' ? emit('neg', 'float', [v]) : emit('sub', 'int', [num(0), v]);
      }
      case 'bin': {
        if (e.op === '&&' || e.op === '||') {
          const rhs = newBlock();
          const join = newBlock();
          const l = value(e.l);
          const short = num(e.op === '&&' ? 0 : 1, 'bool');
          e.op === '&&' ? cond(l, rhs, join) : cond(l, join, rhs);
          seal(rhs);
          cur = rhs;
          const r = value(e.r);
          br(join);
          seal(join);
          cur = join;
          const phi = make('phi', 'bool', [short, r]);
          join.phis.push(phi);
          return phi;
        }
        const l = value(e.l);
        const r = value(e.r);
        line = e.line;
        return emit(ARITH[e.op], e.ty!, [l, r]);
      }
      case 'new': return emit('new', e.ty!, [value(e.len)]);
      case 'index': {
        const arr = value(e.arr);
        const idx = value(e.idx);
        line = e.line;
        emit('check', 'void', [idx, emit('len', 'int', [arr])]);
        return emit('load', e.ty!, [arr, idx]);
      }
      case 'call': return call(e);
    }
  }

  function call(e: Extract<Expr, { k: 'call' }>): Instr {
    if (e.name === 'print') {
      // Primero se evalúa todo; solo después se escribe.
      const vals = e.args.map((a) => {
        if (a.k !== 'str') return value(a);
        let n = mod.strings.indexOf(a.value);
        if (n < 0) n = mod.strings.push(a.value) - 1;
        return num(n);
      });
      line = e.line;
      vals.forEach((v, i) => {
        if (i) emit('host', 'void', [], { name: 'print_sp' });
        const a = e.args[i];
        emit('host', 'void', [v], { name: a.k === 'str' ? 'print_str' : `print_${a.ty}` });
      });
      return emit('host', 'void', [], { name: 'print_nl' });
    }
    const args = e.args.map(value);
    line = e.line;
    const t = args[0]?.ty;
    switch (e.name) {
      case 'len': return emit('len', 'int', args);
      case 'int': return t === 'float' ? emit('f2i', 'int', args) : t === 'bool' ? emit('select', 'int', [args[0], num(1), num(0)]) : args[0];
      case 'float': return t === 'int' ? emit('i2f', 'float', args) : args[0];
      case 'abs':
        if (t === 'float') return emit('abs', 'float', args);
        return emit('select', 'int', [emit('lt', 'bool', [args[0], num(0)]), emit('sub', 'int', [num(0), args[0]]), args[0]]);
      case 'min': case 'max':
        if (t === 'float') return emit(e.name, 'float', args);
        return emit('select', 'int', [emit(e.name === 'min' ? 'lt' : 'gt', 'bool', args), ...args]);
      case 'sqrt': case 'floor': case 'ceil': return emit(e.name, 'float', args);
    }
    return emit(BUILTINS[e.name] ? 'host' : 'call', e.ty!, args, { name: e.name });
  }

  const loops: { brk: Block; cont: Block }[] = [];
  const block = (body: Stmt[]) => body.forEach(stmt);

  function assign(s: Extract<Stmt, { k: 'assign' }>): void {
    const t = s.target;
    const combine = (old: () => Instr) => {
      if (!s.op) return value(s.value);
      const l = old();
      const r = value(s.value);
      line = s.line;
      return emit(ARITH[s.op], t.ty!, [l, r]);
    };
    if (t.k === 'name') {
      const v = combine(() => value(t));
      line = s.line;
      if (t.sym!.global) emit('gset', 'void', [v], { name: t.name }); else write(t.sym!, v);
    } else if (t.k === 'index') {
      const arr = value(t.arr);
      const idx = value(t.idx);
      line = s.line;
      emit('check', 'void', [idx, emit('len', 'int', [arr])]);
      const v = combine(() => emit('load', t.ty!, [arr, idx]));
      line = s.line;
      emit('store', 'void', [arr, idx, v]);
    }
  }

  function stmt(s: Stmt): void {
    line = s.line;
    switch (s.k) {
      case 'let': return write(s.sym!, value(s.init));
      case 'assign': return assign(s);
      case 'expr': value(s.e); return;
      case 'return': {
        const v = s.value && value(s.value);
        cur.term = { k: 'ret', value: v };
        return dead();
      }
      case 'break': br(loops[loops.length - 1].brk); return dead();
      case 'continue': br(loops[loops.length - 1].cont); return dead();
      case 'if': {
        const then = newBlock();
        const join = newBlock();
        const els = s.else ? newBlock() : join;
        const c = value(s.cond);
        cond(c, then, els);
        seal(then);
        cur = then; block(s.then); br(join);
        if (s.else) { seal(els); cur = els; block(s.else); br(join); }
        seal(join);
        cur = join;
        return;
      }
      case 'while': {
        const head = newBlock();
        const body = newBlock();
        const exit = newBlock();
        br(head);
        cur = head;
        cond(value(s.cond), body, exit);
        seal(body);
        loops.push({ brk: exit, cont: head });
        cur = body; block(s.body); br(head);
        loops.pop();
        seal(head); seal(exit);
        cur = exit;
        return;
      }
      case 'for': {
        const lo = value(s.lo);
        const hi = value(s.hi); // el límite se evalúa una sola vez
        const head = newBlock();
        const body = newBlock();
        const step = newBlock();
        const exit = newBlock();
        write(s.sym!, lo);
        br(head);
        cur = head;
        line = s.line;
        cond(emit('lt', 'bool', [read(s.sym!), hi]), body, exit);
        seal(body);
        loops.push({ brk: exit, cont: step });
        cur = body; block(s.body); br(step);
        loops.pop();
        seal(step);
        cur = step;
        line = s.line;
        write(s.sym!, emit('add', 'int', [read(s.sym!), num(1)]));
        br(head);
        seal(head); seal(exit);
        cur = exit;
      }
    }
  }

  block(src.body);
  if (src.ret !== 'void') cur.term = { k: 'ret', value: num(0, src.ret) }; // inalcanzable: lo garantiza check
  prune(fn);
  trivialPhis(fn);
  return fn;
}

/** Un phi cuyos argumentos son todos el mismo valor (o él mismo) sobra. */
export function trivialPhis(fn: Func): boolean {
  const map = new Map<Instr, Instr>();
  const r = (i: Instr): Instr => { while (map.has(i)) i = map.get(i)!; return i; };
  for (let changed = true; changed;) {
    changed = false;
    for (const b of fn.blocks)
      for (const phi of b.phis) {
        if (map.has(phi)) continue;
        const others = new Set(phi.args.map(r).filter((a) => a !== phi));
        if (others.size === 1) { map.set(phi, [...others][0]); changed = true; }
      }
  }
  substitute(fn, map);
  return map.size > 0;
}
