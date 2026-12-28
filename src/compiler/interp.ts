import { evalOp, Trap } from './eval';
import { type Block, type Instr, isFloat, type Module } from './ir';

export interface Host {
  print(text: string): void;
  screen?(data: Int32Array): void;
}
type Arr = Int32Array | Float64Array;

export const PURE_FNS: Record<string, (x: number, y: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, atan2: Math.atan2, pow: Math.pow,
};
export const fmtFloat = (x: number) => (Number.isInteger(x) && Math.abs(x) < 1e15 ? `${Object.is(x, -0) ? '-0' : x}.0` : String(+x.toPrecision(10)));
export const MAX_BYTES = 64 * 1024 * 1024;

/**
 * Intérprete directo de la IR. Es el oráculo de los tests: ejecuta el módulo en
 * cualquier punto de la optimización y el resultado debe ser idéntico.
 */
export class Interp {
  private globals = new Map<string, number | Arr>();
  private line = '';
  private bytes = 0;
  steps = 0;
  constructor(private mod: Module, private host: Host, private fuel = Infinity) {
    for (const g of mod.globals) this.globals.set(g.name, g.ty.startsWith('[') ? new Int32Array(0) : 0);
  }
  get screen(): Int32Array | undefined { return this.globals.get('screen') as Int32Array | undefined; }
  has(name: string) { return this.mod.fns.has(name); }

  call(name: string, args: (number | Arr)[] = [], depth = 0): number | Arr {
    if (depth > 800) throw new Trap('stack');
    const fn = this.mod.fns.get(name)!;
    const v: (number | Arr)[] = new Array(fn.nextId);
    fn.params.forEach((p, i) => { v[p.id] = args[i]; });
    let b: Block = fn.blocks[0];
    let from: Block | undefined;
    for (;;) {
      if (b.phis.length) {
        const k = b.preds.indexOf(from!);
        const vals = b.phis.map((p) => v[p.args[k].id]); // copia paralela
        b.phis.forEach((p, n) => { v[p.id] = vals[n]; });
        this.steps += b.phis.length;
      }
      for (const i of b.body) v[i.id] = this.exec(i, v, depth) as number;
      if ((this.fuel -= b.body.length + 1) < 0) throw new Trap('fuel');
      const t = b.term;
      if (t.k === 'ret') return t.value ? v[t.value.id] : 0;
      from = b;
      if (t.k === 'br') b = t.to;
      else { this.steps++; b = v[t.cond.id] ? t.then : t.else; }
    }
  }

  private exec(i: Instr, v: (number | Arr)[], depth: number): number | Arr | void {
    if (i.op === 'const') return i.imm!;
    this.steps++;
    const a = i.args;
    const x = a[0] && (v[a[0].id] as number);
    const y = a[1] && (v[a[1].id] as number);
    switch (i.op) {
      case 'select': return x ? y : v[a[2].id];
      case 'gget': return this.globals.get(i.name!)!;
      case 'gset': this.globals.set(i.name!, x); return;
      case 'len': return (x as unknown as Arr).length;
      case 'check': if (x < 0 || x >= y) throw new Trap('bounds', i.line); return;
      case 'load': return (x as unknown as Arr)[y];
      case 'store': (x as unknown as Arr)[y] = v[a[2].id] as number; return;
      case 'new': {
        const float = i.ty === '[float]';
        this.bytes += 8 + x * (float ? 8 : 4);
        if (x < 0 || x > 1 << 24 || this.bytes > MAX_BYTES) throw new Trap('memory', i.line);
        return float ? new Float64Array(x) : new Int32Array(x);
      }
      case 'call': return this.call(i.name!, a.map((k) => v[k.id]), depth + 1);
      case 'host': return this.hostCall(i.name!, x, y);
    }
    return evalOp(i.op, isFloat(a[0].ty), x, y);
  }

  private hostCall(name: string, x: number, y: number): number | void {
    if (PURE_FNS[name]) return PURE_FNS[name](x, y);
    if (name === 'print_nl') { this.host.print(this.line); this.line = ''; }
    else this.line += printPiece(name, x, this.mod.strings);
  }
}

export function printPiece(name: string, x: number, strings: string[]): string {
  switch (name) {
    case 'print_int': return String(x);
    case 'print_float': return fmtFloat(x);
    case 'print_bool': return x ? 'true' : 'false';
    case 'print_str': return strings[x];
    case 'print_sp': return ' ';
  }
  throw new Error(`import desconocido: ${name}`);
}
