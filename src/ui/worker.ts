import { compile } from '../compiler';
import { Trap, type TrapKind } from '../compiler/eval';
import { type Host, Interp } from '../compiler/interp';
import type { Module } from '../compiler/ir';
import { instantiate, type Program } from '../compiler/run';

export type Req = { k: 'load'; src: string; optimize: boolean } | { k: 'frame'; t: number } | { k: 'measure'; src: string };
export type Res =
  | { k: 'ready'; animated: boolean; out: string[]; interpreted: boolean }
  | { k: 'frame'; pixels: ArrayBuffer; ms: number; out: string[] }
  | { k: 'trap'; kind: TrapKind; line: number; out: string[] }
  | { k: 'measured'; ms: (number | null)[] };

let program: Program | undefined;
let out: string[] = [];
const host: Host = { print: (l) => { if (out.length < 400) out.push(l); } };
const send = (r: Res, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(r, transfer);

function interpreted(mod: Module): Program {
  const vm = new Interp(mod, host);
  vm.call('$init');
  return {
    main: vm.has('main') ? () => { vm.call('main'); } : undefined,
    frame: vm.has('frame') ? (t) => { vm.call('frame', [t]); } : undefined,
    screen: () => vm.screen,
  };
}
function start(src: string, optimize: boolean): [Program, boolean] {
  const c = compile(src, { optimize });
  try { return [instantiate(c.bytes!, c.mod!.strings, host), false]; }
  catch (e) {
    if (e instanceof Trap) throw e;
    return [interpreted(c.mod!), true]; // hay páginas cuya política de seguridad prohíbe Wasm
  }
}
const pixels = () => { const s = program!.screen(); return s ? s.slice().buffer as ArrayBuffer : new ArrayBuffer(0); };

/** Mediana del tiempo de un fotograma, con un presupuesto fijo por motor. */
function time(p: Program): number {
  p.main?.();
  const run = p.frame ?? p.main;
  if (!run) return 0;
  const times: number[] = [];
  const end = performance.now() + 700;
  do {
    const t0 = performance.now();
    run(1 + times.length / 60);
    times.push(performance.now() - t0);
  } while (performance.now() < end && times.length < 200);
  return times.sort((a, b) => a - b)[times.length >> 1];
}

self.onmessage = ({ data }: MessageEvent<Req>) => {
  out = [];
  try {
    if (data.k === 'load') {
      const [p, slow] = start(data.src, data.optimize);
      program = p;
      p.main?.();
      const printed = out;
      send({ k: 'ready', animated: !!p.frame, out: printed, interpreted: slow });
      if (!p.frame) { const px = pixels(); send({ k: 'frame', pixels: px, ms: 0, out: [] }, [px]); }
    } else if (data.k === 'frame') {
      const t0 = performance.now();
      program!.frame!(data.t);
      const ms = performance.now() - t0;
      const px = pixels();
      send({ k: 'frame', pixels: px, ms, out }, [px]);
    } else {
      const slow = time(interpreted(compile(data.src, { optimize: false }).mod!));
      const fast = [false, true].map((o) => { const [p, fell] = start(data.src, o); return fell ? null : time(p); });
      send({ k: 'measured', ms: [slow, ...fast] });
    }
  } catch (e) {
    if (e instanceof Trap) send({ k: 'trap', kind: e.kind, line: e.line, out });
    else throw e;
  }
};
