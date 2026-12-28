import type { Expr, Fn, LetStmt, Param, Program, Stmt, Ty } from './ast';
import { type Diag, type Msg, msg } from './diag';
import type { Tok } from './lexer';

/** Precedencia de operadores binarios (Pratt). Más alto = liga más fuerte. */
const PREC: Record<string, number> = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6,
  '<': 7, '<=': 7, '>': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};

class SyntaxErr extends Error {}

/**
 * Parser descendente recursivo con recuperación: tras un error salta hasta el
 * siguiente punto seguro, de modo que un fallo no oculta los demás.
 */
export function parse(toks: Tok[], diags: Diag[]): Program {
  let p = 0;
  const peek = () => toks[p];
  const prev = () => toks[Math.max(0, p - 1)];
  const at = (v: string) => (peek().k === 'op' || peek().k === 'kw') && peek().v === v;
  const eat = (v: string) => (at(v) ? (p++, true) : false);

  function fail(m: Msg, t = peek()): never {
    diags.push({ from: t.from, to: Math.max(t.to, t.from + 1), line: t.line, msg: m });
    throw new SyntaxErr();
  }
  const shown = () => (peek().k === 'eof' ? ['el final del archivo', 'end of file'] : [`«${peek().v}»`, `“${peek().v}”`]);
  function expect(v: string): Tok {
    if (at(v)) return toks[p++];
    if (v === ';') {
      // El punto y coma que falta se señala donde debería estar, no en la línea siguiente.
      const t = prev();
      diags.push({ from: Math.max(t.from, t.to - 1), to: t.to, line: t.line, msg: msg('Falta «;» al final', 'Missing “;” here') });
      throw new SyntaxErr();
    }
    const [es, en] = shown();
    return fail(msg(`Se esperaba «${v}» y apareció ${es}`, `Expected “${v}”, found ${en}`));
  }
  function ident(): Tok {
    if (peek().k === 'name') return toks[p++];
    const [es, en] = shown();
    return fail(msg(`Se esperaba un nombre y apareció ${es}`, `Expected a name, found ${en}`));
  }
  const span = (start: Tok) => ({ from: start.from, to: prev().to, line: start.line });

  function type(): Ty {
    if (eat('[')) {
      const t = type();
      expect(']');
      if (t !== 'int' && t !== 'float') fail(msg('Solo hay arreglos de int o float', 'Arrays can only hold int or float'), prev());
      return `[${t}]` as Ty;
    }
    for (const t of ['int', 'float', 'bool'] as const) if (eat(t)) return t;
    const [es, en] = shown();
    return fail(msg(`Se esperaba un tipo y apareció ${es}`, `Expected a type, found ${en}`));
  }

  function primary(): Expr {
    const t = peek();
    if (t.k === 'int' || t.k === 'float') {
      p++;
      const value = Number(t.v);
      if (t.k === 'int' && value > 0xffffffff) fail(msg('El entero no cabe en 32 bits', 'Integer does not fit in 32 bits'), t);
      return { k: 'num', value: t.k === 'int' ? value | 0 : value, isFloat: t.k === 'float', ...span(t) };
    }
    if (t.k === 'str') { p++; return { k: 'str', value: t.v, ...span(t) }; }
    if (eat('true') || eat('false')) return { k: 'bool', value: t.v === 'true', ...span(t) };
    if (eat('(')) { const e = expr(); expect(')'); return { ...e, ...span(t) }; }
    if (eat('new')) {
      const elem = type();
      if (elem !== 'int' && elem !== 'float') fail(msg('Solo hay arreglos de int o float', 'Arrays can only hold int or float'), prev());
      expect('[');
      const len = expr();
      expect(']');
      return { k: 'new', elem: elem as 'int' | 'float', len, ...span(t) };
    }
    // int(x) y float(x) son conversiones con sintaxis de llamada.
    if (t.k === 'name' || ((t.v === 'int' || t.v === 'float') && t.k === 'kw')) {
      p++;
      if (at('(') || t.k === 'kw') {
        expect('(');
        const args: Expr[] = [];
        while (!at(')')) { args.push(expr()); if (!eat(',')) break; }
        expect(')');
        return { k: 'call', name: t.v, args, nameTo: t.to, ...span(t) };
      }
      return { k: 'name', name: t.v, ...span(t) };
    }
    const [es, en] = shown();
    return fail(msg(`Se esperaba una expresión y apareció ${es}`, `Expected an expression, found ${en}`));
  }

  function unary(): Expr {
    const t = peek();
    for (const op of ['-', '!'] as const)
      if (eat(op)) { const e = unary(); return { k: 'un', op, e, ...span(t) }; }
    let e = primary();
    while (eat('[')) { const idx = expr(); expect(']'); e = { k: 'index', arr: e, idx, ...span(t) }; }
    return e;
  }

  function expr(min = 1): Expr {
    const start = peek();
    let l = unary();
    for (;;) {
      const op = peek();
      const prec = op.k === 'op' ? PREC[op.v] : undefined;
      if (!prec || prec < min) return l;
      p++;
      const r = expr(prec + 1);
      l = { k: 'bin', op: op.v, l, r, ...span(start), line: op.line };
    }
  }

  function letStmt(): LetStmt {
    const t = toks[p++];
    const name = ident().v;
    const ann = eat(':') ? type() : undefined;
    expect('=');
    const init = expr();
    expect(';');
    return { k: 'let', name, mut: t.v === 'var', ann, init, ...span(t) };
  }

  function stmt(): Stmt {
    const t = peek();
    if (at('let') || at('var')) return letStmt();
    if (eat('if')) {
      const cond = expr();
      const then = block();
      let els: Stmt[] | undefined;
      if (eat('else')) els = at('if') ? [stmt()] : block();
      return { k: 'if', cond, then, else: els, ...span(t) };
    }
    if (eat('while')) { const cond = expr(); const body = block(); return { k: 'while', cond, body, ...span(t) }; }
    if (eat('for')) {
      const name = ident().v;
      expect('in');
      const lo = expr();
      expect('..');
      const hi = expr();
      const body = block();
      return { k: 'for', name, lo, hi, body, ...span(t) };
    }
    if (eat('break')) { expect(';'); return { k: 'break', ...span(t) }; }
    if (eat('continue')) { expect(';'); return { k: 'continue', ...span(t) }; }
    if (eat('return')) {
      const value = at(';') ? undefined : expr();
      expect(';');
      return { k: 'return', value, ...span(t) };
    }
    const e = expr();
    for (const op of ['=', '+=', '-=', '*=', '/='])
      if (eat(op)) {
        if (e.k !== 'name' && e.k !== 'index')
          fail(msg('Solo se puede asignar a una variable o a un elemento', 'Only variables and elements can be assigned'), t);
        const value = expr();
        expect(';');
        return { k: 'assign', target: e, op: op.slice(0, -1), value, ...span(t) };
      }
    expect(';');
    return { k: 'expr', e, ...span(t) };
  }

  function block(): Stmt[] {
    expect('{');
    const out: Stmt[] = [];
    while (!at('}') && peek().k !== 'eof' && !at('fn')) {
      const start = p;
      try { out.push(stmt()); }
      catch (e) {
        if (!(e instanceof SyntaxErr)) throw e;
        if (p === start) p++;
        // Salta al próximo «;» o al inicio de una sentencia.
        while (peek().k !== 'eof' && !at('}') && !at('fn') && prev().v !== ';' &&
          !['let', 'var', 'if', 'while', 'for', 'return'].some(at)) p++;
      }
    }
    expect('}');
    return out;
  }

  const prog: Program = { fns: [], globals: [] };
  while (peek().k !== 'eof') {
    const t = peek();
    try {
      if (at('let') || at('var')) { prog.globals.push(letStmt()); continue; }
      if (!eat('fn')) {
        const [es, en] = shown();
        fail(msg(`Aquí solo pueden ir «fn», «let» o «var», y apareció ${es}`, `Only “fn”, “let” or “var” can appear here, found ${en}`));
      }
      const name = ident();
      expect('(');
      const params: Param[] = [];
      while (!at(')')) {
        const n = ident();
        expect(':');
        params.push({ name: n.v, ty: type(), from: n.from, to: n.to });
        if (!eat(',')) break;
      }
      expect(')');
      const ret: Ty = eat('->') ? type() : 'void';
      const fn: Fn = { name: name.v, params, ret, body: [], nameFrom: name.from, nameTo: name.to, ...span(t) };
      prog.fns.push(fn);
      fn.body = block();
      fn.to = prev().to;
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
      if (peek() === t) p++;
      while (peek().k !== 'eof' && !at('fn')) p++;
    }
  }
  return prog;
}
