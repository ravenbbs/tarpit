import { trivialPhis } from './build';
import { evalOp, FOLDABLE, Trap } from './eval';
import { type Block, cost, dominators, type Func, type Instr, isFloat, isPure, isRemovable, type Module, prune, substitute, succs } from './ir';

/** Un pase transforma una función y dice si cambió algo. */
export type Pass = (fn: Func, mod: Module) => boolean;

const constant = (fn: Func, like: Instr, imm: number): Instr => ({ id: fn.nextId++, op: 'const', ty: like.ty, args: [], imm, line: like.line });
const isC = (i: Instr, v?: number) => i.op === 'const' && (v === undefined || i.imm === v);

/** Plegado de constantes, identidades algebraicas y reducción de fuerza. */
export const fold: Pass = (fn) => {
  let changed = false;
  for (let again = true; again;) {
    again = false;
    const map = new Map<Instr, Instr>();
    for (const b of fn.blocks)
      for (const i of b.body) {
        const r = simplify(fn, i);
        if (!r) continue;
        again = changed = true;
        if (r === i) continue;
        if (r.op === 'const' && !fn.params.includes(r) && r.id === fn.nextId - 1) {
          // Una constante nueva ocupa el lugar de la instrucción plegada.
          Object.assign(i, { op: 'const', args: [], imm: r.imm, name: undefined });
        } else map.set(i, r);
      }
    substitute(fn, map);
  }
  return changed;
};

function simplify(fn: Func, i: Instr): Instr | undefined {
  const [x, y, z] = i.args;
  if (FOLDABLE.has(i.op) && i.args.every((a) => isC(a))) {
    try { return constant(fn, i, evalOp(i.op, isFloat(x.ty), x.imm!, y?.imm)); }
    catch (e) { if (e instanceof Trap) return undefined; throw e; } // la trampa debe ocurrir al ejecutar
  }
  if (i.op === 'select') {
    if (isC(x)) return x.imm ? y : z;
    if (y === z) return y;
  }
  if (i.op === 'len' && x.op === 'new' && isC(x.args[0]) && x.args[0].imm! >= 0) return constant(fn, i, x.args[0].imm!);
  if (i.op === 'eq' && x.ty === 'bool' && isC(y, 0) && x.op === 'eq' && x.args[0].ty === 'bool' && isC(x.args[1], 0)) return x.args[0]; // !!a
  if (!x || isFloat(x.ty)) {
    // En coma flotante solo valen las identidades exactas: x+0 falla con -0 y x*0 con NaN.
    if ((i.op === 'mul' || i.op === 'div') && isC(y, 1)) return x;
    if (i.op === 'mul' && isC(x, 1)) return y;
    return undefined;
  }
  switch (i.op) {
    case 'add': case 'or': case 'xor':
      if (isC(y, 0)) return x;
      if (isC(x, 0)) return y;
      break;
    case 'sub':
      if (isC(y, 0)) return x;
      if (x === y) return constant(fn, i, 0);
      break;
    case 'shl': case 'shr': if (isC(y, 0)) return x; break;
    case 'mul':
      if (isC(x) && !isC(y)) { i.args = [y, x]; return i; }
      if (isC(y, 0)) return y;
      if (isC(y, 1)) return x;
      if (isC(y) && y.imm! > 1 && (y.imm! & (y.imm! - 1)) === 0) {
        const k: Instr = constant(fn, i, 31 - Math.clz32(y.imm!));
        for (const b of fn.blocks) { const at = b.body.indexOf(i); if (at >= 0) { b.body.splice(at, 0, k); break; } }
        i.op = 'shl';
        i.args = [x, k];
        return i;
      }
      break;
    case 'div': if (isC(y, 1)) return x; break;
    case 'and': if (isC(y, 0)) return y; if (x === y || isC(y, -1)) return x; break;
    case 'eq': case 'le': case 'ge': if (x === y) return constant(fn, i, 1); break;
    case 'ne': case 'lt': case 'gt': if (x === y) return constant(fn, i, 0); break;
  }
  // (a + c1) + c2 → a + (c1 + c2)
  if (i.op === 'add' && isC(y) && x.op === 'add' && isC(x.args[1])) {
    const k = constant(fn, i, (x.args[1].imm! + y.imm!) | 0);
    for (const b of fn.blocks) { const at = b.body.indexOf(i); if (at >= 0) { b.body.splice(at, 0, k); break; } }
    i.args = [x.args[0], k];
    return i;
  }
  return undefined;
}

/** Ramas con condición constante, bloques vacíos y cadenas de bloques en línea recta. */
export const simplifyCfg: Pass = (fn) => {
  let changed = false;
  for (let again = true; again;) {
    again = false;
    for (const b of fn.blocks) {
      if (b.term.k !== 'if') continue;
      const { cond, then, else: els } = b.term;
      if (then === els) {
        // Las dos aristas llegan al mismo sitio: sobra una entrada si los phi coinciden.
        const [p, q] = then.preds.flatMap((x, k) => (x === b ? [k] : []));
        if (!then.phis.every((phi) => phi.args[p] === phi.args[q])) continue;
        then.preds.splice(q, 1);
        then.phis.forEach((phi) => phi.args.splice(q, 1));
        b.term = { k: 'br', to: then };
        again = true;
      } else if (isC(cond)) {
        const [keep, drop] = cond.imm ? [then, els] : [els, then];
        const k = drop.preds.indexOf(b);
        drop.preds.splice(k, 1);
        drop.phis.forEach((phi) => phi.args.splice(k, 1));
        b.term = { k: 'br', to: keep };
        again = true;
      }
    }
    if (again) { prune(fn); trivialPhis(fn); }

    for (const b of fn.blocks) {
      // b → s, y s no tiene otra entrada: se fusionan.
      while (b.term.k === 'br' && b.term.to.preds.length === 1 && b.term.to !== b && b.term.to !== fn.blocks[0]) {
        const s: Block = b.term.to;
        substitute(fn, new Map(s.phis.map((phi) => [phi, phi.args[0]])));
        b.body.push(...s.body);
        s.body = [];
        b.term = s.term;
        for (const n of succs(b)) n.preds = n.preds.map((p) => (p === s ? b : p));
        s.term = { k: 'ret' };
        s.preds = [];
        again = true;
      }
      // Bloque vacío que solo reenvía: sus entradas saltan directo al destino.
      if (b !== fn.blocks[0] && b.term.k === 'br' && !b.phis.length && b.body.every((i) => i.op === 'const') && b.preds.length && b.term.to !== b) {
        const to = b.term.to;
        if (b.body.length || b.preds.some((p) => p === b || (to.phis.length && to.preds.includes(p)) || (p.term.k === 'if' && (p.term.then === to || p.term.else === to)))) continue;
        const k = to.preds.indexOf(b);
        to.preds.splice(k, 1, ...b.preds);
        for (const phi of to.phis) phi.args.splice(k, 1, ...b.preds.map(() => phi.args[k]));
        for (const p of b.preds) {
          if (p.term.k === 'br') p.term.to = to;
          else if (p.term.k === 'if') { if (p.term.then === b) p.term.then = to; if (p.term.else === b) p.term.else = to; }
        }
        b.preds = [];
        again = true;
      }
    }
    if (again) { changed = true; prune(fn); }
  }
  return changed;
};

/** Marca lo que tiene efectos, sigue sus operandos y borra el resto. */
export const dce: Pass = (fn) => {
  const live = new Set<Instr>();
  const work: Instr[] = [];
  const mark = (i: Instr) => { if (!live.has(i)) { live.add(i); work.push(i); } };
  for (const b of fn.blocks) {
    b.body.forEach((i) => { if (!isRemovable(i)) mark(i); });
    if (b.term.k === 'if') mark(b.term.cond);
    if (b.term.k === 'ret' && b.term.value) mark(b.term.value);
  }
  while (work.length) work.pop()!.args.forEach(mark);
  let removed = 0;
  for (const b of fn.blocks) {
    const n = b.phis.length + b.body.length;
    b.phis = b.phis.filter((i) => live.has(i));
    b.body = b.body.filter((i) => live.has(i));
    removed += n - b.phis.length - b.body.length;
  }
  return removed > 0;
};

/** Un global `let` no cambia después de $init, así que leerlo es puro en el resto del programa. */
const stableGlobal = (i: Instr, fn: Func, mod: Module) =>
  i.op === 'gget' && fn.name !== '$init' && !mod.globals.find((g) => g.name === i.name)!.mut;

/**
 * Numeración global de valores: si un cálculo idéntico domina a otro, el
 * segundo se reutiliza. También quita comprobaciones de límites repetidas.
 */
export const gvn: Pass = (fn, mod) => {
  const dom = dominators(fn);
  const map = new Map<Instr, Instr>();
  const drop = new Set<Instr>();
  const r = (i: Instr): Instr => { while (map.has(i)) i = map.get(i)!; return i; };
  const COMM = new Set(['add', 'mul', 'and', 'or', 'xor', 'eq', 'ne']);

  const stack: [Block, Map<string, Instr>][] = [[fn.blocks[0], new Map()]];
  while (stack.length) {
    const [b, table] = stack.pop()!;
    for (const i of b.body) {
      const known = isPure(i) || i.op === 'check' || stableGlobal(i, fn, mod);
      if (!known) continue;
      let ids = i.args.map((a) => r(a).id);
      if (COMM.has(i.op)) ids = ids.sort((p, q) => p - q);
      const imm = i.op === 'const' ? (Object.is(i.imm, -0) ? '-0' : i.imm) : '';
      const key = `${i.op}|${i.ty}|${i.args[0]?.ty ?? ''}|${i.name ?? ''}|${imm}|${ids}`;
      const prev = table.get(key);
      if (!prev) table.set(key, i);
      else if (i.op === 'check') drop.add(i);
      else map.set(i, prev);
    }
    for (const k of dom.kids.get(b)!) stack.push([k, new Map(table)]);
  }
  for (const b of fn.blocks) if (drop.size) b.body = b.body.filter((i) => !drop.has(i));
  substitute(fn, map);
  return map.size + drop.size > 0;
};

export interface Loop { head: Block; blocks: Set<Block> }
/** Bucles naturales: una arista b→h donde h domina a b. */
export function findLoops(fn: Func): Loop[] {
  const dom = dominators(fn);
  const loops = new Map<Block, Loop>();
  for (const b of fn.blocks)
    for (const h of succs(b)) {
      if (!dom.dominates(h, b)) continue;
      const loop = loops.get(h) ?? { head: h, blocks: new Set([h]) };
      loops.set(h, loop);
      const work = [b];
      while (work.length) {
        const x = work.pop()!;
        if (loop.blocks.has(x)) continue;
        loop.blocks.add(x);
        work.push(...x.preds);
      }
    }
  return [...loops.values()].sort((a, b) => a.blocks.size - b.blocks.size); // de dentro hacia fuera
}

/** Inserta un bloque vacío en la arista a→b; sirve de antesala del bucle. */
function splitEdge(fn: Func, a: Block, b: Block): Block {
  const mid: Block = { id: fn.nextBlock++, phis: [], body: [], preds: [a], term: { k: 'br', to: b } };
  if (a.term.k === 'if') { if (a.term.then === b) a.term.then = mid; else a.term.else = mid; }
  b.preds[b.preds.indexOf(a)] = mid;
  fn.blocks.splice(fn.blocks.indexOf(b), 0, mid);
  return mid;
}

/** Saca de los bucles los cálculos que dan lo mismo en cada vuelta. */
export const licm: Pass = (fn, mod) => {
  let changed = false;
  for (const { head, blocks } of findLoops(fn)) {
    const outside = head.preds.filter((p) => !blocks.has(p));
    if (outside.length !== 1) continue;
    let pre = outside[0];
    if (pre.term.k === 'if') pre = splitEdge(fn, pre, head);
    const inside = new Set<Instr>();
    const written = new Set<string>();
    let calls = false;
    for (const b of blocks) {
      b.phis.forEach((i) => inside.add(i));
      for (const i of b.body) {
        inside.add(i);
        if (i.op === 'gset') written.add(i.name!);
        if (i.op === 'call') calls = true;
      }
    }
    for (let again = true; again;) {
      again = false;
      for (const b of fn.blocks) {
        if (!blocks.has(b)) continue;
        b.body = b.body.filter((i) => {
          const movable = isPure(i) || stableGlobal(i, fn, mod) || (i.op === 'gget' && !calls && !written.has(i.name!));
          if (!movable || i.args.some((a) => inside.has(a))) return true;
          pre.body.push(i);
          inside.delete(i);
          again = true;
          if (i.op !== 'const') changed = true;
          return false;
        });
      }
    }
  }
  return changed;
};

/**
 * Quita comprobaciones de límites demostrables: 0 ≤ i porque i arranca en una
 * constante no negativa y solo crece, e i < n porque una rama anterior lo exige.
 */
export const boundsCheck: Pass = (fn) => {
  const dom = dominators(fn);
  const home = new Map<Instr, Block>();
  for (const b of fn.blocks) for (const i of [...b.phis, ...b.body]) home.set(i, b);

  const nonNegative = (i: Instr): boolean => {
    if (isC(i)) return i.imm! >= 0;
    if (i.op === 'and') return i.args.some((a) => isC(a) && a.imm! >= 0);
    if (i.op !== 'phi') return false;
    const head = home.get(i)!;
    const t = head.term;
    // El contador no se desborda si la cabecera exige i < algo antes de sumarle 1.
    const guarded = t.k === 'if' && t.cond.op === 'lt' && t.cond.args[0] === i && t.then !== t.else;
    return i.args.every((a, k) => (isC(a) && a.imm! >= 0) ||
      (guarded && a.op === 'add' && a.args[0] === i && isC(a.args[1], 1) &&
        dom.dominates((t as { then: Block }).then, head.preds[k]) && (t as { then: Block }).then.preds.length === 1));
  };
  const below = (idx: Instr, len: Instr, at: Block): boolean => {
    if (isC(idx) && isC(len)) return idx.imm! < len.imm!;
    if (idx.op === 'and' && isC(len) && idx.args.some((a) => isC(a) && a.imm! >= 0 && a.imm! < len.imm!)) return true;
    for (let b = at; ; b = dom.idom.get(b)!) {
      const p = b.preds.length === 1 ? b.preds[0] : undefined;
      const t = p?.term;
      if (t?.k === 'if' && t.then === b && t.else !== b && t.cond.op === 'lt' && t.cond.args[0] === idx) {
        const n = t.cond.args[1];
        if (n === len || (isC(n) && isC(len) && n.imm! <= len.imm!)) return true;
      }
      if (b === fn.blocks[0]) return false;
    }
  };
  let removed = 0;
  for (const b of fn.blocks)
    b.body = b.body.filter((i) => {
      if (i.op !== 'check' || !nonNegative(i.args[0]) || !below(i.args[0], i.args[1], b)) return true;
      removed++;
      return false;
    });
  return removed > 0;
};

const INLINE_COST = 40;
const GROWTH_LIMIT = 1500;

/** Copia funciones pequeñas en el lugar de la llamada. */
export const inline: Pass = (fn, mod) => {
  let changed = false;
  for (let n = 0; n < fn.blocks.length; n++) {
    const b = fn.blocks[n];
    const at = b.body.findIndex((i) => i.op === 'call' && i.name !== fn.name && small(mod.fns.get(i.name!)!));
    if (at < 0 || cost(fn) > GROWTH_LIMIT) continue;
    const site = b.body[at];
    const callee = mod.fns.get(site.name!)!;

    // Parte el bloque en dos: antes y después de la llamada.
    const after: Block = { id: fn.nextBlock++, phis: [], body: b.body.splice(at).slice(1), preds: [], term: b.term };
    for (const s of succs(after)) s.preds = s.preds.map((p) => (p === b ? after : p));

    const vals = new Map<Instr, Instr>(callee.params.map((p, k) => [p, site.args[k]]));
    const blocks = new Map<Block, Block>();
    for (const c of callee.blocks) {
      const copy = (i: Instr): Instr => { const d = { ...i, id: fn.nextId++ }; vals.set(i, d); return d; };
      blocks.set(c, { id: fn.nextBlock++, phis: c.phis.map(copy), body: c.body.map(copy), preds: [], term: { k: 'ret' } });
    }
    const v = (i: Instr) => vals.get(i)!;
    const rets: Instr[] = [];
    for (const [c, d] of blocks) {
      for (const i of [...d.phis, ...d.body]) i.args = i.args.map(v);
      d.preds = c.preds.map((p) => blocks.get(p)!);
      const t = c.term;
      if (t.k === 'br') d.term = { k: 'br', to: blocks.get(t.to)! };
      else if (t.k === 'if') d.term = { k: 'if', cond: v(t.cond), then: blocks.get(t.then)!, else: blocks.get(t.else)!, line: t.line };
      else {
        d.term = { k: 'br', to: after };
        after.preds.push(d);
        if (t.value) rets.push(v(t.value));
      }
    }
    const entry = blocks.get(callee.blocks[0])!;
    entry.preds.push(b);
    b.term = { k: 'br', to: entry };
    fn.blocks.splice(n + 1, 0, ...blocks.values(), after);
    if (rets.length) {
      const phi: Instr = { id: fn.nextId++, op: 'phi', ty: site.ty, args: rets, line: site.line };
      after.phis.push(phi);
      substitute(fn, new Map([[site, phi]]));
    }
    changed = true;
  }
  if (changed) { prune(fn); trivialPhis(fn); }
  return changed;

  function small(callee: Func): boolean {
    return callee.name !== fn.name && cost(callee) <= INLINE_COST && !callee.blocks.some((b) => b.body.some((i) => i.op === 'call'));
  }
};

/** Los globales `let` con valor constante se reemplazan por ese valor en todo el módulo. */
export function constGlobals(mod: Module): boolean {
  const known = new Map<string, number>();
  for (const i of mod.fns.get('$init')!.blocks.flatMap((b) => b.body))
    if (i.op === 'gset' && isC(i.args[0]) && !mod.globals.find((g) => g.name === i.name)!.mut) known.set(i.name!, i.args[0].imm!);
  let changed = false;
  for (const fn of mod.fns.values())
    for (const b of fn.blocks)
      for (const i of b.body)
        if (i.op === 'gget' && known.has(i.name!)) { Object.assign(i, { op: 'const', imm: known.get(i.name!), name: undefined }); changed = true; }
  return changed;
}

/** Orden de llamadas: primero las hojas, para que la inserción vea funciones ya optimizadas. */
export function bottomUp(mod: Module): Func[] {
  const out: Func[] = [];
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const fn = mod.fns.get(name)!;
    for (const b of fn.blocks) for (const i of b.body) if (i.op === 'call') visit(i.name!);
    out.push(fn);
  };
  for (const name of mod.fns.keys()) visit(name);
  return out;
}

/** Quita las funciones a las que ya nadie llama. */
export function dropUnused(mod: Module): boolean {
  const live = new Set<string>();
  const visit = (name: string) => {
    if (live.has(name) || !mod.fns.has(name)) return;
    live.add(name);
    for (const b of mod.fns.get(name)!.blocks) for (const i of b.body) if (i.op === 'call') visit(i.name!);
  };
  ['$init', 'main', 'frame'].forEach(visit);
  const n = mod.fns.size;
  for (const name of [...mod.fns.keys()]) if (!live.has(name)) mod.fns.delete(name);
  return mod.fns.size !== n;
}
