/** Generador de programas aleatorios bien tipados que siempre terminan. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type T = 'int' | 'float' | 'bool';
interface V { name: string; ty: T | 'arr' | 'farr'; mut: boolean }

export function generate(seed: number): string {
  const rand = rng(seed);
  const n = (k: number) => Math.floor(rand() * k);
  const pick = <A>(xs: A[]) => xs[n(xs.length)];
  let id = 0;
  let budget = 60;
  const fns: { name: string; params: T[]; ret: T }[] = [];
  let scope: V[] = [];
  const vars = (ty: V['ty'], mut = false) => scope.filter((v) => v.ty === ty && (!mut || v.mut));

  const int = () => String(pick([0, 1, 2, 3, 4, 7, 8, 16, 31, 100, 255, 65536, 2147483647]));
  const float = () => pick(['0.0', '1.0', '0.5', '2.0', '3.25', '1e9', '0.001']);
  /** Índices casi siempre válidos, con bastantes casos justo en la frontera. */
  const index = (d: number) => {
    const r = rand();
    if (r < 0.55) return `(${expr('int', d - 1)}) & 3`;
    if (r < 0.7) return `(${expr('int', d - 1)}) & 7`;
    if (r < 0.95) return String(pick([0, 1, 2, 3, 3, 4, 7, 8]));
    return expr('int', d - 1);
  };

  function expr(ty: T, d: number): string {
    const vs = vars(ty);
    if (d <= 0 || rand() < 0.2) {
      if (vs.length && rand() < 0.75) return pick(vs).name;
      return ty === 'int' ? int() : ty === 'float' ? float() : pick(['true', 'false']);
    }
    const callable = fns.filter((f) => f.ret === ty);
    if (callable.length && rand() < 0.12) { const f = pick(callable); return `${f.name}(${f.params.map((p) => expr(p, d - 1)).join(', ')})`; }
    const e = (t: T) => expr(t, d - 1);
    if (ty === 'bool') return pick([
      () => `(${e('int')} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${e('int')})`,
      () => `(${e('float')} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${e('float')})`,
      () => `(${e('bool')} ${pick(['&&', '||', '==', '!='])} ${e('bool')})`,
      () => `!${e('bool')}`,
    ])();
    if (ty === 'float') return pick([
      () => `(${e('float')} ${pick(['+', '-', '*', '/'])} ${e('float')})`,
      () => `(${e('float')} ${pick(['+', '-', '*'])} ${e('float')})`,
      () => `float(${e('int')})`, () => `-${e('float')}`,
      () => `${pick(['sqrt', 'floor', 'ceil', 'abs', 'sin', 'cos'])}(${e('float')})`,
      () => `${pick(['min', 'max'])}(${e('float')}, ${e('float')})`,
      () => { const a = vars('farr'); return a.length ? `${pick(a).name}[${index(d)}]` : e('float'); },
    ])();
    return pick([
      () => `(${e('int')} ${pick(['+', '-', '*', '&', '|', '^'])} ${e('int')})`,
      () => `(${e('int')} ${pick(['+', '-', '*'])} ${int()})`,
      () => `(${e('int')} ${pick(['/', '%'])} ${rand() < 0.8 ? pick(['1', '2', '3', '8', '-1']) : e('int')})`,
      () => `(${e('int')} ${pick(['<<', '>>'])} ${pick(['1', '3', '31', '33'])})`,
      () => `int(${e('float')})`, () => `int(${e('bool')})`, () => `-${e('int')}`, () => `abs(${e('int')})`,
      () => `${pick(['min', 'max'])}(${e('int')}, ${e('int')})`,
      () => { const a = [...vars('arr')]; return a.length ? `${pick(a).name}[${index(d)}]` : e('int'); },
      () => { const a = [...vars('arr'), ...vars('farr')]; return a.length ? `len(${pick(a).name})` : e('int'); },
    ])();
  }

  function body(depth: number, loop: boolean, ret?: T): string {
    const saved = scope;
    scope = [...scope];
    const out: string[] = [];
    for (let k = 1 + n(5); k-- && budget-- > 0;) out.push(stmt(depth, loop, ret));
    scope = saved;
    return out.join('\n');
  }

  function stmt(depth: number, loop: boolean, ret?: T): string {
    const ty = pick<T>(['int', 'int', 'float', 'bool']);
    const r = rand();
    if (r < 0.25) {
      const name = `v${id++}`;
      const mut = rand() < 0.75;
      const s = `${mut ? 'var' : 'let'} ${name} = ${expr(ty, 3)};`;
      scope.push({ name, ty, mut });
      return s;
    }
    if (r < 0.34) { const name = `a${id++}`; const fl = rand() < 0.5; const s = `let ${name} = new ${fl ? 'float' : 'int'}[${pick(['4', '7', '8', '8', '9', '(5 + 3)', `min(${expr('int', 1)} & 15, 9)`])}];`; scope.push({ name, ty: fl ? 'farr' : 'arr', mut: false }); return s; }
    if (r < 0.52) {
      const vs = vars(ty, true);
      if (vs.length) return `${pick(vs).name} = ${expr(ty, 3)};`;
    }
    if (r < 0.62) {
      const fl = rand() < 0.5;
      const as = vars(fl ? 'farr' : 'arr');
      if (as.length) return `${pick(as).name}[${index(2)}] ${pick(['=', '+=', '*='])} ${expr(fl ? 'float' : 'int', 2)};`;
    }
    if (depth > 0) {
      if (r < 0.74) return `if ${expr('bool', 2)} {\n${body(depth - 1, loop, ret)}\n}${rand() < 0.5 ? ` else {\n${body(depth - 1, loop, ret)}\n}` : ''}`;
      if (r < 0.82) {
        const name = `i${id++}`;
        const saved = scope;
        const arrs = [...vars('arr'), ...vars('farr')];
        const hi = arrs.length && rand() < 0.5 ? `len(${pick(arrs).name})` : String(n(9));
        scope = [...scope, { name, ty: 'int', mut: false }];
        const other = pick(arrs); // a veces, un arreglo distinto del que da el límite
        const direct = other && rand() < 0.8 ? `${other.name}[${name}] += ${other.ty === 'arr' ? '1' : '0.5'};\n` : '';
        const s = `for ${name} in ${rand() < 0.93 ? '0' : '-1'}..${hi} {\n${direct}${body(depth - 1, true, ret)}\n}`;
        scope = saved;
        return s;
      }
      if (r < 0.88) {
        const name = `w${id++}`;
        return `var ${name} = 0;\nwhile ${name} < ${1 + n(6)} && ${expr('bool', 1)} {\n${name} += 1;\n${body(depth - 1, true, ret)}\n}`;
      }
    }
    if (loop && r < 0.92) return `if ${expr('bool', 2)} { ${pick(['break', 'continue'])}; }`;
    if (ret && r < 0.94) return `if ${expr('bool', 2)} { return ${expr(ret, 2)}; }`;
    return `print(${expr(ty, 3)}, ${expr(pick<T>(['int', 'float']), 2)});`;
  }

  const globals: V[] = [];
  let src = '';
  for (let k = n(4); k--;) {
    const ty = pick<T>(['int', 'float']);
    const g = { name: `g${id++}`, ty, mut: rand() < 0.6 };
    scope = [...globals];
    src += `${g.mut ? 'var' : 'let'} ${g.name} = ${expr(ty, 2)};\n`;
    globals.push(g);
  }
  for (let k = n(4); k--;) {
    const params = Array.from({ length: n(3) }, () => pick<T>(['int', 'float', 'bool']));
    const ret = pick<T>(['int', 'float', 'bool']);
    const name = `f${id++}`;
    scope = [...globals, ...params.map((ty, i) => ({ name: `p${i}`, ty, mut: false }))];
    budget = 14;
    const b = body(2, false, ret);
    src += `fn ${name}(${params.map((p, i) => `p${i}: ${p}`).join(', ')}) -> ${ret} {\n${b}\nreturn ${expr(ret, 2)};\n}\n`;
    fns.push({ name, params, ret });
  }
  scope = [...globals];
  budget = 50;
  src += `fn main() {\n${Array.from({ length: 4 }, () => stmt(3, false)).join('\n')}\n`;
  src += scope.filter((v) => v.ty !== 'arr' && v.ty !== 'farr').map((v) => `print("${v.name}", ${v.name});`).join('\n') + '\n}\n';
  return src;
}
