import { Trap, type TrapKind } from './eval';
import { type Host, printPiece, PURE_FNS } from './interp';
import { IMPORTS } from './wasm';

export interface Program { main?(): void; frame?(t: number): void; screen(): Int32Array | undefined }

const KINDS: TrapKind[] = ['div', 'bounds', 'memory'];

/** Traduce los fallos del motor de Wasm a los del lenguaje. */
export function toTrap(e: unknown): unknown {
  if (e instanceof Trap) return e;
  if (e instanceof WebAssembly.RuntimeError && /divide|overflow|remainder/.test(e.message)) return new Trap('div');
  if (e instanceof RangeError || (e instanceof WebAssembly.RuntimeError && /stack/.test(e.message))) return new Trap('stack');
  return e;
}

export function instantiate(bytes: Uint8Array<ArrayBuffer>, strings: string[], host: Host): Program {
  let line = '';
  const env: Record<string, (x: number, y: number) => number | void> = {
    ...PURE_FNS,
    print_nl: () => { host.print(line); line = ''; },
    trap: (kind, at) => { throw new Trap(KINDS[kind], at); },
  };
  for (const [name] of IMPORTS) env[name] ??= (x) => { line += printPiece(name, x, strings); };
  const wrap = <A extends unknown[]>(f?: (...a: A) => void) => f && ((...a: A) => { try { f(...a); } catch (e) { throw toTrap(e); } });
  const { exports: ex } = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env });
  const x = ex as unknown as { $init(): void; main?(): void; frame?(t: number): void; memory: WebAssembly.Memory; screen?: WebAssembly.Global };
  wrap(x.$init)!();
  return {
    main: wrap(x.main), frame: wrap(x.frame),
    screen() {
      const p = x.screen?.value as number | undefined;
      return p ? new Int32Array(x.memory.buffer, p + 8, new Int32Array(x.memory.buffer, p, 1)[0]) : undefined;
    },
  };
}
