import type { Program } from './ast';
import { build } from './build';
import { check } from './check';
import type { Diag } from './diag';
import { type Func, type Module, cost, show, showTerm, succs, verify } from './ir';
import { lex } from './lexer';
import { parse } from './parser';
import { bottomUp, boundsCheck, constGlobals, dce, dropUnused, findLoops, fold, gvn, inline, licm, type Pass, simplifyCfg } from './passes';
import { PRELUDE } from './prelude';
import { type Emitted, emitModule, encode, type Section } from './wasm';

export interface BlockView { id: number; lines: { text: string; line: number; id: number; term?: boolean }[]; succs: number[]; loop: boolean }
export interface Stage {
  pass: string;
  /** Coste estático total del módulo tras el pase. */
  cost: number;
  fns: Map<string, BlockView[]>;
}
export interface Compiled {
  diags: Diag[];
  ast?: Program;
  mod?: Module;
  stages: Stage[];
  fns: Emitted[];
  bytes?: Uint8Array<ArrayBuffer>;
  sections: Section[];
  ms: number;
}

const PASSES: Record<string, Pass> = { fold, cfg: simplifyCfg, dce, gvn, licm, bounds: boundsCheck, inline };
/** Orden de los pases. `globals` y `unused` miran el módulo entero. */
export const PIPELINE = ['cfg', 'fold', 'globals', 'dce', 'inline', 'unused', 'fold', 'cfg', 'gvn', 'licm', 'bounds', 'gvn', 'fold', 'cfg', 'dce'];

export function view(fn: Func): BlockView[] {
  const heads = new Set(findLoops(fn).map((l) => l.head));
  return fn.blocks.map((b) => ({
    id: b.id,
    lines: [
      ...b.phis.map((i) => ({ text: show(i, b.preds), line: i.line, id: i.id })),
      ...b.body.filter((i) => i.op !== 'const').map((i) => ({ text: show(i), line: i.line, id: i.id })),
      { text: showTerm(b.term), line: b.term.k === 'if' ? b.term.line : -1, id: -1, term: true },
    ],
    succs: succs(b).map((s) => s.id),
    loop: heads.has(b),
  }));
}

export interface Options { optimize?: boolean; stages?: boolean; verify?: boolean; onStage?(mod: Module, pass: string): void }

export function compile(src: string, { optimize = true, stages = false, verify: check_ = false, onStage }: Options = {}): Compiled {
  const t0 = performance.now();
  const diags: Diag[] = [];
  const out: Compiled = { diags, stages: [], fns: [], sections: [], ms: 0 };
  const std = parse(lex(PRELUDE, diags, true), diags);
  const user = parse(lex(src, diags), diags);
  const prog: Program = { fns: [...std.fns, ...user.fns], globals: [...std.globals, ...user.globals] };
  out.ast = user;
  // Con errores de sintaxis el árbol está incompleto: revisar tipos solo añadiría ruido.
  if (!diags.length) check(prog, diags);
  diags.sort((a, b) => a.from - b.from);
  if (diags.length) { out.ms = performance.now() - t0; return out; }

  const mod = build(prog);
  const snap = (pass: string) => {
    if (check_) for (const f of mod.fns.values()) verify(f);
    onStage?.(mod, pass);
    if (stages) out.stages.push({ pass, cost: [...mod.fns.values()].reduce((n, f) => n + cost(f), 0), fns: new Map([...mod.fns].map(([n, f]) => [n, view(f)])) });
  };
  dropUnused(mod);
  snap('ssa');
  if (optimize)
    for (const name of PIPELINE) {
      let changed = false;
      if (name === 'globals') changed = constGlobals(mod);
      else if (name === 'unused') changed = dropUnused(mod);
      else for (const fn of bottomUp(mod)) changed = PASSES[name](fn, mod) || changed;
      if (changed) snap(name);
    }
  out.mod = mod;
  out.fns = emitModule(mod);
  Object.assign(out, encode(out.fns, mod));
  out.ms = performance.now() - t0;
  return out;
}
