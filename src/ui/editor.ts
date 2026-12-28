import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, indentUnit, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, setDiagnostics } from '@codemirror/lint';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { KEYWORDS } from '../compiler/lexer';

const language = StreamLanguage.define({
  token(s) {
    if (s.eatSpace()) return null;
    if (s.match('//')) { s.skipToEnd(); return 'comment'; }
    if (s.match(/^"[^"]*"?/)) return 'string';
    if (s.match(/^(0x[0-9a-fA-F]+|\d+(\.(?!\.)\d*)?([eE][+-]?\d+)?)/)) return 'number';
    const w = s.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
    if (w) return ['int', 'float', 'bool'].includes(w[0]) ? 'typeName' : KEYWORDS.has(w[0]) ? 'keyword' : s.peek() === '(' ? 'propertyName' : null;
    s.next();
    return null;
  },
  languageData: { commentTokens: { line: '//' }, closeBrackets: { brackets: ['(', '[', '{', '"'] } },
});
const colors = HighlightStyle.define([
  { tag: tags.comment, color: '#7a6a4c', fontStyle: 'italic' },
  { tag: tags.keyword, color: '#a9431f', fontWeight: '700' },
  { tag: tags.typeName, color: '#45304f', fontWeight: '700' },
  { tag: tags.number, color: '#1f6169' },
  { tag: tags.string, color: '#1f6169' },
  { tag: tags.propertyName, color: '#6b2f7d' },
]);

/** Línea señalada desde otra capa. */
const link = StateEffect.define<number>();
const linked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects)
      if (e.is(link)) return e.value > 0 && e.value <= tr.state.doc.lines ? Decoration.set([Decoration.line({ class: 'cm-linked' }).range(tr.state.doc.line(e.value).from)]) : Decoration.none;
    return tr.docChanged ? Decoration.none : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function createEditor(parent: HTMLElement, doc: string, on: { change(src: string): void; line(n: number): void }) {
  let last = 1;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(), history(), drawSelection(), highlightActiveLine(), highlightActiveLineGutter(), bracketMatching(),
        indentUnit.of('  '), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]), language, syntaxHighlighting(colors), linked,
        EditorView.contentAttributes.of({ 'aria-label': 'Código fuente / Source code' }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) on.change(u.state.doc.toString());
          const n = u.state.doc.lineAt(u.state.selection.main.head).number;
          if (n !== last || u.docChanged) { last = n; on.line(n); }
        }),
      ],
    }),
  });
  return {
    get text() { return view.state.doc.toString(); },
    get line() { return last; },
    set(text: string) { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 } }); view.scrollDOM.scrollTop = 0; },
    diagnose(ds: Diagnostic[]) {
      const max = view.state.doc.length;
      view.dispatch(setDiagnostics(view.state, ds.map((d) => ({ ...d, from: Math.min(d.from, max), to: Math.min(d.to, max) }))));
    },
    point(line: number) { view.dispatch({ effects: link.of(line) }); },
    go(pos: number) { const p = Math.min(pos, view.state.doc.length); view.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: 'center' }) }); view.focus(); },
  };
}
