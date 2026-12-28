import { type Diag, msg } from './diag';

export type TokKind = 'int' | 'float' | 'str' | 'name' | 'kw' | 'op' | 'eof';
export interface Tok { k: TokKind; v: string; from: number; to: number; line: number }

export const KEYWORDS = new Set([
  'fn', 'let', 'var', 'if', 'else', 'while', 'for', 'in', 'return', 'break', 'continue',
  'true', 'false', 'new', 'int', 'float', 'bool',
]);

// Los operadores largos van primero: el lexer toma siempre la coincidencia más larga.
const OPS = [
  '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '->', '..', '+=', '-=', '*=', '/=',
  '+', '-', '*', '/', '%', '&', '|', '^', '<', '>', '=', '!', '(', ')', '{', '}', '[', ']', ',', ';', ':',
];

export function lex(src: string, diags: Diag[], builtin = false): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let line = builtin ? 0 : 1;
  const push = (k: TokKind, from: number, v = src.slice(from, i)) => toks.push({ k, v, from, to: i, line });

  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { if (!builtin) line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }

    const from = i;
    if (/[0-9]/.test(c)) {
      const m = /^(0x[0-9a-fA-F]+|[0-9]+(\.(?!\.)[0-9]*)?([eE][+-]?[0-9]+)?)/.exec(src.slice(i, i + 64))!;
      i += m[0].length;
      const isFloat = !m[0].startsWith('0x') && /[.eE]/.test(m[0]);
      push(isFloat ? 'float' : 'int', from);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;
      const word = src.slice(from, i);
      push(KEYWORDS.has(word) ? 'kw' : 'name', from);
      continue;
    }
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"' && src[i] !== '\n') i++;
      if (src[i] === '"') { i++; push('str', from, src.slice(from + 1, i - 1)); }
      else {
        diags.push({ from, to: i, line, msg: msg('Falta cerrar la cadena con "', 'Unterminated string, expected "') });
        push('str', from, src.slice(from + 1, i));
      }
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) { i += op.length; push('op', from); continue; }
    i++;
    diags.push({ from, to: i, line, msg: msg(`Carácter inesperado «${c}»`, `Unexpected character “${c}”`) });
  }
  toks.push({ k: 'eof', v: '', from: src.length, to: src.length, line });
  return toks;
}
