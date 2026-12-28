import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './style.css';
import { type Compiled, compile } from '../compiler';
import type { TrapKind } from '../compiler/eval';
import { wat } from '../compiler/wasm';
import { EXAMPLES } from '../examples';
import { createEditor } from './editor';
import { drawGraph } from './graph';
import { onLang, say, store, toggleLang, tr } from './lang';
import { count, drawTree, roots } from './tree';
import RunWorker from './worker?worker&inline';
import type { Req, Res } from './worker';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('screen');
const ctx = canvas.getContext('2d')!;
const select = $<HTMLSelectElement>('example');
const opt = $<HTMLInputElement>('opt');
const consoleEl = $('console');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let result!: Compiled;
let treeFn = '', graphFn = '', watFn = '';
let stage = -1; // -1: el último

// ── Ejecución ──────────────────────────────────────────────────────────────

let worker: Worker | undefined;
let watchdog = 0;
let playing = !calm;
let animated = false;
let failed = false;
let waiting = false;
let clock = 0;
let lastTick = 0;
let printed: string[] = [];
const recent: number[] = [];

const TRAPS: Record<TrapKind, [string, string]> = {
  div: ['División entre cero', 'Division by zero'],
  bounds: ['Índice fuera del arreglo', 'Index out of bounds'],
  memory: ['No hay memoria para ese arreglo', 'Not enough memory for that array'],
  fuel: ['El programa no termina', 'The program does not end'],
  stack: ['Demasiadas llamadas anidadas', 'Too many nested calls'],
};
function log(lines: string[]): void {
  if (!lines.length) return;
  printed = [...printed, ...lines].slice(-200);
  consoleEl.textContent = printed.join('\n');
  consoleEl.scrollTop = consoleEl.scrollHeight;
}
function halt(message: string): void {
  failed = true;
  waiting = false;
  clearTimeout(watchdog);
  log([message]);
  controls();
}
function post(w: Worker, m: Req): void {
  w.postMessage(m);
  clearTimeout(watchdog);
  watchdog = window.setTimeout(() => { w.terminate(); halt(tr('Se detuvo: tardó más de 6 segundos', 'Stopped: it took over 6 seconds')); }, 6000);
}
function start(): void {
  worker?.terminate();
  const w = (worker = new RunWorker());
  printed = [];
  recent.length = 0;
  consoleEl.textContent = '';
  failed = false;
  waiting = true;
  clock = 0;
  w.onmessage = ({ data }: MessageEvent<Res>) => {
    if (w !== worker) return;
    clearTimeout(watchdog);
    waiting = false;
    if (data.k === 'ready') {
      animated = data.animated;
      log(data.out);
      if (data.interpreted) log([tr('Esta página no permite Wasm: se usa el intérprete, mucho más lento.', 'This page blocks Wasm: using the interpreter, which is much slower.')]);
      if (animated) { clock = calm ? 1 : 0; waiting = true; post(w, { k: 'frame', t: clock }); }
      controls();
    } else if (data.k === 'frame') {
      log(data.out);
      if (data.pixels.byteLength === 256000) ctx.putImageData(new ImageData(new Uint8ClampedArray(data.pixels), 320, 200), 0, 0);
      if (animated) {
        recent.push(data.ms);
        if (recent.length > 30) recent.shift();
        const ms = [...recent].sort((a, b) => a - b)[recent.length >> 1];
        $('fps').textContent = `${ms.toFixed(1)} ms ${tr('por fotograma', 'per frame')}`;
      }
    } else if (data.k === 'trap') {
      log(data.out);
      halt(`${tr(...TRAPS[data.kind])}${data.line ? tr(`, línea ${data.line}`, `, line ${data.line}`) : ''}`);
    }
  };
  w.onerror = (e) => halt(e.message);
  $('fps').textContent = '';
  post(w, { k: 'load', src: editor.text, optimize: opt.checked });
}
function tick(now: number): void {
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;
  if (playing && animated && !failed && !waiting && worker) {
    clock += dt;
    waiting = true;
    post(worker, { k: 'frame', t: clock });
  }
  requestAnimationFrame(tick);
}
function controls(): void {
  $('play').textContent = failed || !animated ? tr('Ejecutar', 'Run') : playing ? tr('Pausar', 'Pause') : tr('Reanudar', 'Resume');
}
$('play').onclick = () => {
  if (failed || !animated) { if (!result.diags.length) start(); }
  else playing = !playing;
  controls();
};

// ── Comparación de velocidad ───────────────────────────────────────────────

$('measure').onclick = () => {
  if (result.diags.length) return;
  const btn = $<HTMLButtonElement>('measure');
  const was = playing;
  playing = false; // que la animación no compita por la CPU
  btn.disabled = true;
  $('results').textContent = tr('Midiendo…', 'Measuring…');
  const w = new RunWorker();
  const finish = () => { clearTimeout(limit); w.terminate(); btn.disabled = false; playing = was; controls(); };
  const fail = () => { finish(); $('results').textContent = tr('No se pudo medir este programa.', 'This program could not be measured.'); };
  const limit = window.setTimeout(fail, 30_000);
  w.onerror = fail;
  w.onmessage = ({ data }: MessageEvent<Res>) => {
    if (data.k !== 'measured') return fail();
    finish();
    const max = Math.max(...data.ms.map((m) => m ?? 0), 0.001);
    const names = [tr('Intérprete', 'Interpreter'), 'Wasm', tr('Optimizado', 'Optimized')];
    $('results').replaceChildren(...data.ms.map((ms, i) => {
      const lane = document.createElement('div');
      lane.className = 'lane';
      const bar = document.createElement('div');
      const fill = bar.appendChild(document.createElement('i'));
      fill.style.width = `${((ms ?? 0) / max) * 100}%`;
      const text = (s: string) => Object.assign(document.createElement('span'), { textContent: s });
      lane.append(text(names[i]), bar, text(ms === null ? '—' : `${ms < 10 ? ms.toFixed(2) : ms.toFixed(0)} ms`));
      return lane;
    }));
  };
  w.postMessage({ k: 'measure', src: editor.text } satisfies Req);
};

// ── Capas ──────────────────────────────────────────────────────────────────

const PASS: Record<string, { es: string; en: string; des: string; den: string }> = {
  ssa: { es: 'Inicio', en: 'Start', des: 'Forma SSA recién construida: cada valor se define una sola vez.', den: 'Fresh SSA form: every value is defined exactly once.' },
  cfg: { es: 'Ramas', en: 'Branches', des: 'Fusiona bloques en línea recta y quita ramas cuyo resultado ya se conoce.', den: 'Merges straight-line blocks and drops branches with a known outcome.' },
  fold: { es: 'Constantes', en: 'Constants', des: 'Calcula ahora lo que no depende de la ejecución y simplifica la aritmética.', den: 'Computes what does not depend on running and simplifies arithmetic.' },
  globals: { es: 'Globales', en: 'Globals', des: 'Sustituye los globales fijos por su valor.', den: 'Replaces fixed globals with their value.' },
  dce: { es: 'Limpieza', en: 'Cleanup', des: 'Borra los cálculos que nadie usa.', den: 'Deletes computations nobody uses.' },
  inline: { es: 'Inserción', en: 'Inlining', des: 'Copia las funciones pequeñas en el sitio de la llamada. Crece ahora para encoger después.', den: 'Copies small functions into their call sites. It grows now to shrink later.' },
  unused: { es: 'Sin uso', en: 'Unused', des: 'Quita las funciones a las que ya nadie llama.', den: 'Removes functions nobody calls any more.' },
  gvn: { es: 'Repetidos', en: 'Repeats', des: 'Reutiliza resultados idénticos ya calculados, incluidas las comprobaciones de límites.', den: 'Reuses identical results already computed, bounds checks included.' },
  licm: { es: 'Bucles', en: 'Loops', des: 'Saca de los bucles lo que da lo mismo en cada vuelta.', den: 'Moves work that never changes out of loops.' },
  bounds: { es: 'Límites', en: 'Bounds', des: 'Elimina comprobaciones de límites que se pueden demostrar.', den: 'Removes bounds checks that can be proven safe.' },
};
const pick = (names: string[], current: string) => (names.includes(current) ? current : ['frame', 'main'].find((n) => names.includes(n)) ?? names[0]);
function tabs(id: string, names: string[], current: string, choose: (n: string) => void): void {
  $(id).replaceChildren(...names.map((n) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: n.replace('$init', tr('inicio', 'init')) });
    b.setAttribute('aria-pressed', String(n === current));
    b.onclick = () => choose(n);
    return b;
  }));
}
const hover = { hover: (line: number) => editor.point(line) };

function showTree(): void {
  const all = roots(result.ast!);
  if (!all.length) { $('tree').replaceChildren(); $('tree-fns').replaceChildren(); return; }
  treeFn = pick(all.map(([n]) => n), treeFn);
  tabs('tree-fns', all.map(([n]) => n), treeFn, (n) => { treeFn = n; showTree(); });
  drawTree($('tree'), all.find(([n]) => n === treeFn)![1], hover);
  mark();
}
function showGraph(): void {
  const { stages } = result;
  const at = stage < 0 || stage >= stages.length ? stages.length - 1 : stage;
  const max = Math.max(...stages.map((s) => s.cost));
  $('passes').replaceChildren(...stages.map((s, i) => {
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.setAttribute('aria-pressed', String(i === at));
    const bar = document.createElement('i');
    bar.style.height = `${(s.cost / max) * 118}px`;
    const p = PASS[s.pass];
    b.append(Object.assign(document.createElement('b'), { textContent: String(s.cost) }), bar, tr(p.es, p.en));
    b.onclick = () => { stage = i; showGraph(); };
    return b;
  }));
  $('pass-note').textContent = tr(PASS[stages[at].pass].des, PASS[stages[at].pass].den);
  const names = [...stages[at].fns.keys()];
  // De entrada, la función con más bloques: es la que mejor enseña el flujo de control.
  const richest = names.reduce((a, b) => (stages[at].fns.get(b)!.length > stages[at].fns.get(a)!.length ? b : a));
  const cur = names.includes(graphFn) ? graphFn : richest;
  tabs('graph-fns', names, cur, (n) => { graphFn = n; showGraph(); });
  drawGraph($('graph'), stages[at].fns.get(cur)!, at ? stages[at - 1].fns.get(cur) : undefined, hover);
  mark();
}
function showWat(): void {
  const names = result.fns.map((f) => f.name);
  const cur = pick(names, watFn);
  tabs('wat-fns', names, cur, (n) => { watFn = n; showWat(); });
  $('wat').replaceChildren(...wat(result.fns.find((f) => f.name === cur)!, result.fns, result.mod!).map(({ text, line }) => {
    const li = document.createElement('li');
    li.dataset.line = String(line);
    if (/^\s*(block|loop|if|else|end|br|return)/.test(text)) li.append(Object.assign(document.createElement('span'), { className: 'struct', textContent: text }));
    else li.textContent = text;
    li.onpointerenter = () => hover.hover(line);
    li.onpointerleave = () => hover.hover(0);
    return li;
  }));
  mark();
}
const SECTION_COLORS: Record<string, string> = { header: '#fff8ea', type: '#e5a823', import: '#e07f4f', function: '#8fc1b5', memory: '#d9c7e0', global: '#5fa3a8', export: '#f2cf7a', code: '#b99ac6' };
function showBytes(): void {
  const bytes = result.bytes!;
  document.querySelectorAll('.size').forEach((o) => { o.textContent = bytes.length.toLocaleString(tr('es', 'en')); });
  $('sections').replaceChildren(...result.sections.map((s) => {
    const d = document.createElement('div');
    d.style.cssText = `flex:${s.to - s.from} 1 0;background:${SECTION_COLORS[s.name]}`;
    d.title = `${s.name}: ${s.to - s.from} bytes`;
    if ((s.to - s.from) / bytes.length > 0.07) d.textContent = `${s.name} ${s.to - s.from}`;
    return d;
  }));
  const frag = document.createDocumentFragment();
  for (const s of result.sections)
    for (let i = s.from; i < s.to; i++) {
      const e = document.createElement('span');
      e.textContent = bytes[i].toString(16).padStart(2, '0');
      e.style.color = SECTION_COLORS[s.name];
      frag.append(e);
    }
  $('hex').replaceChildren(frag);
}
/** Señala en todas las capas lo que procede de la línea del cursor. */
function mark(): void {
  const n = String(editor.line);
  document.querySelectorAll('#tree button, #graph .row, #wat li').forEach((e) => e.classList.toggle('on', e.getAttribute('data-line') === n));
}
function showCore(): void {
  const size: Record<string, number> = {
    codigo: editor.text.length / 4, arbol: result.ast ? roots(result.ast).reduce((s, [, n]) => s + count(n), 0) : 0,
    grafo: result.stages.at(-1)?.cost ?? 0, wasm: result.fns.reduce((s, f) => s + f.ops.length, 0), bytes: (result.bytes?.length ?? 0) / 4,
  };
  document.querySelectorAll<HTMLElement>('#core a').forEach((a) => { a.style.flexGrow = String(Math.max(60, size[a.dataset.layer!])); });
}

function build(run = true): void {
  result = compile(editor.text, { optimize: opt.checked, stages: true });
  editor.diagnose(result.diags.map((d) => ({ from: d.from, to: d.to, severity: 'error' as const, message: say(d.msg) })));
  $('problems').replaceChildren(...result.diags.slice(0, 5).map((d) => {
    const li = document.createElement('li');
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `${tr('Línea', 'Line')} ${d.line}: ${say(d.msg)}` });
    b.onclick = () => editor.go(d.from);
    li.append(b);
    return li;
  }));
  if (result.diags.length) return; // las capas conservan la última versión válida
  stage = Math.min(stage, result.stages.length - 1);
  showTree(); showGraph(); showWat(); showBytes(); showCore();
  if (run) start();
}

// ── Arranque ───────────────────────────────────────────────────────────────

const fromHash = () => EXAMPLES.find((e) => '#' + e.id === location.hash);
const saved = store.get('code');
const first = fromHash() ?? EXAMPLES.find((e) => e.id === store.get('example')) ?? EXAMPLES[0];
let timer = 0;
const editor = createEditor($('editor'), !fromHash() && saved ? saved : first.code, {
  change(src) { store.set('code', src); clearTimeout(timer); timer = window.setTimeout(build, 280); },
  line: () => mark(),
});
function load(id: string): void {
  const e = EXAMPLES.find((x) => x.id === id)!;
  select.value = id;
  store.set('example', id);
  treeFn = graphFn = watFn = '';
  stage = -1;
  playing = !calm;
  editor.set(e.code);
  clearTimeout(timer);
  build();
}
const labels = () => { const v = select.value || first.id; select.replaceChildren(...EXAMPLES.map((e) => new Option(tr(e.es, e.en), e.id))); select.value = v; controls(); };
select.onchange = () => load(select.value);
$('reset').onclick = () => load(select.value);
opt.onchange = () => { stage = -1; build(); };
$('lang').onclick = toggleLang;
onLang(() => { labels(); build(false); });
addEventListener('hashchange', () => { const e = fromHash(); if (e) load(e.id); });
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; if (!result.diags.length) showTree(); } });

const inView = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting)
    document.querySelectorAll('#core a').forEach((a) => (a.getAttribute('data-layer') === e.target.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
}, { rootMargin: '-45% 0px -50% 0px' });
document.querySelectorAll('main > section').forEach((s) => inView.observe(s));

if (innerWidth > 1000) $<HTMLDetailsElement>('guide').open = true;
labels();
build();
requestAnimationFrame(tick);
