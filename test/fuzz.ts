import { describe, it } from 'vitest';
import { compile } from '../src/compiler';
import { generate } from './generate';
import { interpret, run } from './helpers';

/** Programas aleatorios en total; `FUZZ=20000 npm test` para una pasada larga. */
const TOTAL = Number(process.env.FUZZ ?? 2000);
export const SHARDS = 4;

/** Vitest ejecuta cada archivo en su propio proceso: repartir semillas usa todos los núcleos. */
export function fuzz(shard: number): void {
  const n = Math.ceil(TOTAL / SHARDS);
  const from = 1 + shard * n;
  describe(`fuzzing diferencial, semillas ${from}–${from + n - 1}`, () => {
    it('intérprete y Wasm coinciden, con y sin optimizar', () => {
      for (let seed = from; seed < from + n; seed++) {
        try { run(generate(seed)); } catch (e) { throw new Error(`semilla ${seed}: ${(e as Error).message}`); }
      }
    }, 600_000);
    it('ningún pase cambia el resultado', () => {
      for (let seed = 1e6 + from; seed < 1e6 + from + n / 8; seed++) {
        const src = generate(seed);
        let want: string | undefined;
        compile(src, { verify: true, onStage(mod, pass) {
          const got = interpret(mod);
          want ??= got;
          if (got !== want) throw new Error(`semilla ${seed}, pase ${pass}:\n${want}\n---\n${got}\n${src}`);
        } });
      }
    }, 600_000);
  });
}
