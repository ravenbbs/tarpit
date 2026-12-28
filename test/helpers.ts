import { compile } from '../src/compiler';
import { Trap } from '../src/compiler/eval';
import { Interp } from '../src/compiler/interp';
import type { Module } from '../src/compiler/ir';
import { instantiate, toTrap } from '../src/compiler/run';

const attempt = (go: () => void, out: string[]) => {
  try { go(); } catch (e) {
    const t = toTrap(e);
    if (!(t instanceof Trap)) throw e;
    out.push(`trampa:${t.kind}${t.line ? `@${t.line}` : ''}`);
  }
  return out.join('\n');
};

export function interpret(mod: Module, fuel = 5e6): string {
  const out: string[] = [];
  return attempt(() => {
    const vm = new Interp(mod, { print: (l) => out.push(l) }, fuel);
    vm.call('$init');
    if (vm.has('main')) vm.call('main');
  }, out);
}

export function runWasm(src: string, optimize: boolean): string {
  const c = compile(src, { optimize, verify: true });
  if (!c.bytes) throw new Error(c.diags.map((d) => `${d.line}: ${d.msg.es}`).join('\n') + '\n' + src);
  const out: string[] = [];
  return attempt(() => instantiate(c.bytes!, c.mod!.strings, { print: (l) => out.push(l) }).main?.(), out);
}

/** Ejecuta por los cuatro caminos y exige que coincidan. */
export function run(src: string): string {
  const results = [
    interpret(compile(src, { optimize: false, verify: true }).mod!),
    interpret(compile(src, { verify: true }).mod!),
    runWasm(src, false),
    runWasm(src, true),
  ];
  if (new Set(results).size !== 1) throw new Error(`Los caminos no coinciden:\n${results.map((r, i) => `[${i}] ${r}`).join('\n')}\n${src}`);
  return results[0];
}
export const main = (body: string) => run(`fn main() { ${body} }`);
export const errors = (src: string) => compile(src).diags.map((d) => `${d.line}: ${d.msg.es}`);
