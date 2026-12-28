import type { Expr, Fn, LetStmt, Program, Stmt } from '../compiler/ast';
import { tr } from './lang';

export interface Node { label: string; from: number; to: number; line: number; kind: 'flow' | 'node' | 'leaf'; kids: Node[]; size: number }

const node = (s: { from: number; to: number; line: number }, label: string, kids: Node[] = [], kind: Node['kind'] = kids.length ? 'node' : 'leaf'): Node =>
  ({ label, from: s.from, to: s.to, line: s.line, kind, kids, size: Math.max(1, kids.reduce((n, k) => n + k.size, 0)) });

function expr(e: Expr): Node {
  switch (e.k) {
    case 'num': return node(e, e.isFloat && Number.isInteger(e.value) ? `${e.value}.0` : String(e.value));
    case 'bool': return node(e, String(e.value));
    case 'str': return node(e, JSON.stringify(e.value));
    case 'name': return node(e, e.name);
    case 'un': return node(e, e.op, [expr(e.e)]);
    case 'bin': return node(e, e.op, [expr(e.l), expr(e.r)]);
    case 'call': return node(e, `${e.name}()`, e.args.map(expr));
    case 'index': return node(e, '[ ]', [expr(e.arr), expr(e.idx)]);
    case 'new': return node(e, `new ${e.elem}[]`, [expr(e.len)]);
  }
}
const list = (label: string, body: Stmt[]): Node[] => (body.length ? [node({ from: body[0].from, to: body[body.length - 1].to, line: body[0].line }, label, body.map(stmt))] : []);
function stmt(s: Stmt): Node {
  switch (s.k) {
    case 'let': return node(s, `${s.mut ? 'var' : 'let'} ${s.name}`, [expr(s.init)]);
    case 'assign': return node(s, `${s.op}=`, [expr(s.target), expr(s.value)]);
    case 'if': return node(s, 'if', [expr(s.cond), ...list('{ }', s.then), ...list('else', s.else ?? [])], 'flow');
    case 'while': return node(s, 'while', [expr(s.cond), ...list('{ }', s.body)], 'flow');
    case 'for': return node(s, `for ${s.name}`, [expr(s.lo), expr(s.hi), ...list('{ }', s.body)], 'flow');
    case 'return': return node(s, 'return', s.value ? [expr(s.value)] : [], 'flow');
    case 'break': case 'continue': return node(s, s.k, [], 'flow');
    case 'expr': return expr(s.e);
  }
}
const root = (f: Fn) => node(f, `fn ${f.name}`, f.body.map(stmt), 'flow');
const globals = (g: LetStmt[]) => node({ from: g[0].from, to: g[g.length - 1].to, line: g[0].line }, tr('globales', 'globals'), g.map(stmt), 'flow');

export const roots = (p: Program): [string, Node][] => [
  ...p.fns.map((f): [string, Node] => [f.name, root(f)]),
  ...(p.globals.length ? [[tr('globales', 'globals'), globals(p.globals)] as [string, Node]] : []),
];
export const count = (n: Node): number => 1 + n.kids.reduce((s, k) => s + count(k), 0);

/** Diagrama de carámbanos: una fila por nivel, hijos bajo su padre. */
export function drawTree(el: HTMLElement, top: Node, on: { hover(line: number): void }): void {
  const path = [top];
  const paint = () => {
    const cur = path[path.length - 1];
    el.replaceChildren();
    const wide = el.clientWidth;
    const rows: HTMLElement[] = [];
    const row = (d: number) => (rows[d] ??= el.appendChild(Object.assign(document.createElement('div'), { className: 'level' })));
    const put = (n: Node, d: number, x: number, w: number, up = false) => {
      const px = w * wide;
      if (px < 3) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = n.kind;
      b.style.left = `${x * 100}%`;
      b.style.width = `calc(${w * 100}% - 2px)`;
      if (px > n.label.length * 8 + 12 || px > 74) b.textContent = n.label;
      b.setAttribute('aria-label', n.label);
      b.title = n.label;
      b.dataset.line = String(n.line);
      b.onclick = () => {
        if (up) path.length = path.indexOf(n) + (n === cur && path.length > 1 ? 0 : 1);
        else if (n.kids.length) {
          const chain: Node[] = [];
          const find = (m: Node): boolean => m === n || m.kids.some((k) => find(k) && (chain.unshift(k), true));
          find(cur);
          path.push(...chain);
        }
        paint();
      };
      b.onpointerenter = () => on.hover(n.line);
      b.onpointerleave = () => on.hover(0);
      row(d).append(b);
    };
    path.forEach((n, d) => put(n, d, 0, 1, true));
    const walk = (n: Node, d: number, x: number, w: number) => {
      for (const k of n.kids) { const kw = (w * k.size) / n.size; put(k, d, x, kw); walk(k, d + 1, x, kw); x += kw; }
    };
    walk(cur, path.length, 0, 1);
  };
  paint();
}
