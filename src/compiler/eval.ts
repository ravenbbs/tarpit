/**
 * Semántica de las operaciones puras. La comparten el plegado de constantes y
 * el intérprete, así que el optimizador no puede discrepar de la ejecución.
 */
const b = (x: boolean) => (x ? 1 : 0);

export function evalOp(op: string, float: boolean, x: number, y = 0): number {
  if (float)
    switch (op) {
      case 'add': return x + y;
      case 'sub': return x - y;
      case 'mul': return x * y;
      case 'div': return x / y;
    }
  switch (op) {
    case 'add': return (x + y) | 0;
    case 'sub': return (x - y) | 0;
    case 'mul': return Math.imul(x, y);
    case 'div':
      if (y === 0 || (x === -2147483648 && y === -1)) throw new Trap('div');
      return (x / y) | 0;
    case 'rem':
      if (y === 0) throw new Trap('div');
      return (x % y) | 0;
    case 'and': return x & y;
    case 'or': return x | y;
    case 'xor': return x ^ y;
    case 'shl': return x << y;
    case 'shr': return x >> y;
    case 'eq': return b(x === y);
    case 'ne': return b(x !== y);
    case 'lt': return b(x < y);
    case 'le': return b(x <= y);
    case 'gt': return b(x > y);
    case 'ge': return b(x >= y);
    case 'neg': return -x;
    case 'sqrt': return Math.sqrt(x);
    case 'abs': return Math.abs(x);
    case 'floor': return Math.floor(x);
    case 'ceil': return Math.ceil(x);
    case 'min': return Math.min(x, y);
    case 'max': return Math.max(x, y);
    case 'i2f': return x;
    // Como i32.trunc_sat_f64_s: satura en los extremos y NaN da 0.
    case 'f2i': return Number.isNaN(x) ? 0 : Math.max(-2147483648, Math.min(2147483647, Math.trunc(x))) | 0;
  }
  throw new Error(`operación desconocida: ${op}`);
}

export type TrapKind = 'div' | 'bounds' | 'memory' | 'fuel' | 'stack';
export class Trap extends Error {
  constructor(public kind: TrapKind, public line = 0) { super(kind); }
}
export const FOLDABLE = new Set([
  'add', 'sub', 'mul', 'div', 'rem', 'and', 'or', 'xor', 'shl', 'shr', 'eq', 'ne', 'lt', 'le', 'gt', 'ge',
  'neg', 'sqrt', 'abs', 'floor', 'ceil', 'min', 'max', 'i2f', 'f2i',
]);
