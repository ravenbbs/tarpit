import type { Expr, Fn, Program, Stmt, Sym, Ty } from './ast';
import { type Diag, type Msg, msg, nearest } from './diag';

interface Sig { params: Ty[]; ret: Ty }

const f = (n: number): Sig => ({ params: Array(n).fill('float'), ret: 'float' });
/** Funciones que resuelve el compilador o el anfitrión, con sus firmas. */
export const BUILTINS: Record<string, Sig> = {
  sin: f(1), cos: f(1), tan: f(1), exp: f(1), log: f(1), atan2: f(2), pow: f(2),
  sqrt: f(1), floor: f(1), ceil: f(1),
};
/** Aceptan int o float y devuelven el mismo tipo. */
const POLY: Record<string, number> = { abs: 1, min: 2, max: 2 };

export function check(prog: Program, diags: Diag[]): void {
  const fns = new Map<string, Fn>();
  const err = (n: { from: number; to: number; line: number }, m: Msg) => { diags.push({ from: n.from, to: n.to, line: n.line, msg: m }); };

  for (const fn of prog.fns) {
    const at = { from: fn.nameFrom, to: fn.nameTo, line: fn.line };
    if (fns.has(fn.name)) err(at, msg(`La función «${fn.name}» ya existe`, `Function “${fn.name}” already exists`));
    if (BUILTINS[fn.name] || POLY[fn.name] || ['print', 'len'].includes(fn.name))
      err(at, msg(`«${fn.name}» es una función del lenguaje`, `“${fn.name}” is built in`));
    fns.set(fn.name, fn);
    if (fn.name === 'main' && (fn.params.length || fn.ret !== 'void'))
      err(at, msg('main no recibe ni devuelve nada', 'main takes nothing and returns nothing'));
    if (fn.name === 'frame' && (fn.params.length !== 1 || fn.params[0].ty !== 'float' || fn.ret !== 'void'))
      err(at, msg('La forma correcta es «fn frame(t: float)»', 'The expected form is “fn frame(t: float)”'));
  }

  let scopes: Map<string, Sym>[] = [new Map()];
  let current: Fn | undefined;
  let loops = 0;

  const lookup = (name: string) => { for (let i = scopes.length; i--;) { const s = scopes[i].get(name); if (s) return s; } };
  const declare = (name: string, ty: Ty, mut: boolean): Sym => {
    const sym = { name, ty, mut, global: scopes.length === 1 };
    scopes[scopes.length - 1].set(name, sym);
    return sym;
  };

  /** Un literal entero sirve donde se espera float; cualquier otra mezcla exige conversión explícita. */
  function coerce(e: Expr, want: Ty): Ty {
    const have = expr(e);
    if (have === 'int' && want === 'float') {
      const lit = e.k === 'un' && e.op === '-' ? e.e : e;
      if (lit.k === 'num') { lit.isFloat = true; lit.ty = 'float'; e.ty = 'float'; return 'float'; }
    }
    return have;
  }
  function want(e: Expr, ty: Ty): void {
    const have = coerce(e, ty);
    if (have === ty || have === 'void' && e.ty === undefined) return;
    const fix = (have === 'int' && ty === 'float') || (have === 'float' && ty === 'int');
    err(e, msg(
      `Se esperaba ${ty} y esto es ${have}${fix ? `. Conviértelo con ${ty}(…)` : ''}`,
      `Expected ${ty}, but this is ${have}${fix ? `. Convert it with ${ty}(…)` : ''}`));
  }

  function expr(e: Expr): Ty { return (e.ty = infer(e)); }

  function infer(e: Expr): Ty {
    switch (e.k) {
      case 'num': return e.isFloat ? 'float' : 'int';
      case 'bool': return 'bool';
      case 'str':
        err(e, msg('Las cadenas solo se usan dentro de print(…)', 'Strings can only be used inside print(…)'));
        return 'int';
      case 'name': {
        const s = lookup(e.name);
        if (!s) {
          const hint = nearest(e.name, scopes.flatMap((m) => [...m.keys()]));
          err(e, msg(`No existe «${e.name}»${hint ? `. ¿Quisiste decir «${hint}»?` : ''}`, `Unknown name “${e.name}”${hint ? `. Did you mean “${hint}”?` : ''}`));
          return 'int';
        }
        e.sym = s;
        return s.ty;
      }
      case 'un': {
        if (e.op === '!') { want(e.e, 'bool'); return 'bool'; }
        const t = expr(e.e);
        if (t !== 'int' && t !== 'float') err(e, msg(`No se puede negar un ${t}`, `Cannot negate a ${t}`));
        return t;
      }
      case 'new': want(e.len, 'int'); return `[${e.elem}]` as Ty;
      case 'index': {
        const t = expr(e.arr);
        want(e.idx, 'int');
        if (t === '[int]') return 'int';
        if (t === '[float]') return 'float';
        err(e.arr, msg(`Esto es ${t}, no un arreglo`, `This is ${t}, not an array`));
        return 'int';
      }
      case 'bin': {
        if (e.op === '&&' || e.op === '||') { want(e.l, 'bool'); want(e.r, 'bool'); return 'bool'; }
        let l = expr(e.l);
        const r = coerce(e.r, l);
        if (l !== r) l = coerce(e.l, r);
        const cmp = ['==', '!=', '<', '<=', '>', '>='].includes(e.op);
        if (l !== r) {
          const mix = (l === 'int' && r === 'float') || (l === 'float' && r === 'int');
          err(e, msg(
            `«${e.op}» mezcla ${l} con ${r}${mix ? '. Convierte uno con int(…) o float(…)' : ''}`,
            `“${e.op}” mixes ${l} and ${r}${mix ? '. Convert one side with int(…) or float(…)' : ''}`));
          return cmp ? 'bool' : 'float';
        }
        const eq = e.op === '==' || e.op === '!=';
        const intOnly = ['%', '&', '|', '^', '<<', '>>'].includes(e.op);
        const ok = l === 'int' || (l === 'float' && !intOnly) || (l === 'bool' && eq);
        if (!ok) err(e, msg(`«${e.op}» no funciona con ${l}`, `“${e.op}” does not work on ${l}`));
        return cmp ? 'bool' : l;
      }
      case 'call': return call(e);
    }
  }

  function call(e: Extract<Expr, { k: 'call' }>): Ty {
    const arity = (n: number): boolean => {
      if (e.args.length === n) return true;
      e.args.forEach((a) => a.k !== 'str' && expr(a));
      err(e, msg(`«${e.name}» recibe ${n} argumento${n === 1 ? '' : 's'}, no ${e.args.length}`, `“${e.name}” takes ${n} argument${n === 1 ? '' : 's'}, not ${e.args.length}`));
      return false;
    };
    if (e.name === 'print') {
      for (const a of e.args) {
        if (a.k === 'str') continue;
        const t = expr(a);
        if (!['int', 'float', 'bool'].includes(t)) err(a, msg(`print no sabe mostrar ${t}`, `print cannot show ${t}`));
      }
      return 'void';
    }
    if (e.name === 'len') {
      if (arity(1) && !expr(e.args[0]).startsWith('[')) err(e.args[0], msg('len necesita un arreglo', 'len needs an array'));
      return 'int';
    }
    if (e.name === 'int' || e.name === 'float') {
      if (arity(1)) {
        const t = expr(e.args[0]);
        if (t !== 'int' && t !== 'float' && !(t === 'bool' && e.name === 'int')) err(e.args[0], msg(`${t} no se convierte a ${e.name}`, `${t} does not convert to ${e.name}`));
      }
      return e.name;
    }
    if (POLY[e.name]) {
      if (!arity(POLY[e.name])) return 'float';
      let t = expr(e.args[0]);
      if (e.args[1]) {
        const r = coerce(e.args[1], t);
        if (t !== r) t = coerce(e.args[0], r);
        if (t !== r) err(e, msg(`«${e.name}» mezcla ${t} con ${r}`, `“${e.name}” mixes ${t} and ${r}`));
      }
      if (t !== 'int' && t !== 'float') { err(e, msg(`«${e.name}» no funciona con ${t}`, `“${e.name}” does not work on ${t}`)); return 'float'; }
      return t;
    }
    const user = fns.get(e.name);
    const sig: Sig | undefined = user ? { params: user.params.map((p) => p.ty), ret: user.ret } : BUILTINS[e.name];
    if (!sig) {
      const hint = nearest(e.name, [...fns.keys(), ...Object.keys(BUILTINS), ...Object.keys(POLY), 'print', 'len']);
      err({ from: e.from, to: e.nameTo, line: e.line }, msg(
        `No existe la función «${e.name}»${hint ? `. ¿Quisiste decir «${hint}»?` : ''}`,
        `Unknown function “${e.name}”${hint ? `. Did you mean “${hint}”?` : ''}`));
      e.args.forEach((a) => a.k !== 'str' && expr(a));
      return 'int';
    }
    if (arity(sig.params.length)) e.args.forEach((a, i) => want(a, sig.params[i]));
    return sig.ret;
  }

  function block(body: Stmt[]): void {
    scopes.push(new Map());
    body.forEach(stmt);
    scopes.pop();
  }

  function letLike(s: Extract<Stmt, { k: 'let' }>): void {
    if (s.ann) want(s.init, s.ann); else expr(s.init);
    let ty = s.ann ?? s.init.ty!;
    if (ty === 'void') { err(s.init, msg('Esta función no devuelve ningún valor', 'This function returns no value')); ty = 'int'; }
    if (scopes[scopes.length - 1].has(s.name)) err(s, msg(`«${s.name}» ya está declarada aquí`, `“${s.name}” is already declared here`));
    s.sym = declare(s.name, ty, s.mut);
  }

  function stmt(s: Stmt): void {
    switch (s.k) {
      case 'let': return letLike(s);
      case 'assign': {
        const t = expr(s.target);
        if (s.target.k === 'name' && s.target.sym && !s.target.sym.mut)
          err(s.target, msg(`«${s.target.name}» es fija. Declárala con var para poder cambiarla`, `“${s.target.name}” is fixed. Declare it with var to change it`));
        want(s.value, t);
        if (s.op && t !== 'int' && t !== 'float') err(s, msg(`«${s.op}=» no funciona con ${t}`, `“${s.op}=” does not work on ${t}`));
        return;
      }
      case 'if': want(s.cond, 'bool'); block(s.then); if (s.else) block(s.else); return;
      case 'while': want(s.cond, 'bool'); loops++; block(s.body); loops--; return;
      case 'for':
        want(s.lo, 'int'); want(s.hi, 'int');
        scopes.push(new Map());
        s.sym = declare(s.name, 'int', false);
        loops++; block(s.body); loops--;
        scopes.pop();
        return;
      case 'break': case 'continue':
        if (!loops) err(s, msg(`«${s.k}» solo vale dentro de un bucle`, `“${s.k}” only works inside a loop`));
        return;
      case 'return': {
        const ret = current!.ret;
        if (s.value) {
          if (ret === 'void') { expr(s.value); err(s, msg(`«${current!.name}» no declara tipo de retorno`, `“${current!.name}” declares no return type`)); }
          else want(s.value, ret);
        } else if (ret !== 'void') err(s, msg(`Falta el valor de retorno (${ret})`, `Missing return value (${ret})`));
        return;
      }
      case 'expr': expr(s.e);
    }
  }

  const returns = (body: Stmt[]): boolean => body.some((s) =>
    s.k === 'return' || (s.k === 'if' && !!s.else && returns(s.then) && returns(s.else)) ||
    (s.k === 'while' && s.cond.k === 'bool' && s.cond.value && !breaks(s.body)));
  const breaks = (body: Stmt[]): boolean => body.some((s) => s.k === 'break' || (s.k === 'if' && (breaks(s.then) || breaks(s.else ?? []))));

  prog.globals.forEach(letLike);
  for (const fn of prog.fns) {
    current = fn;
    scopes = [scopes[0], new Map()];
    for (const p of fn.params) {
      if (scopes[1].has(p.name)) err({ ...p, line: fn.line }, msg(`Parámetro «${p.name}» repetido`, `Duplicate parameter “${p.name}”`));
      p.sym = declare(p.name, p.ty, false);
    }
    block(fn.body);
    if (fn.ret !== 'void' && !returns(fn.body))
      err({ from: fn.nameFrom, to: fn.nameTo, line: fn.line }, msg(
        `«${fn.name}» puede terminar sin devolver ${fn.ret}`, `“${fn.name}” can end without returning ${fn.ret}`));
  }
}
