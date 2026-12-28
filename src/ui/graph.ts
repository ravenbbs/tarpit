import type { BlockView } from '../compiler';

const CH = 7.52, LH = 18, PAD = 12, GAP_X = 36, GAP_Y = 44;
interface N { b?: BlockView; rank: number; x: number; w: number; h: number; up: N[]; down: N[] }

/** Dibujo por capas (Sugiyama): rangos, nodos ficticios, baricentros y relajación. */
export function drawGraph(el: HTMLElement, blocks: BlockView[], prev: BlockView[] | undefined, on: { hover(line: number): void }): void {
  const seen = new Set(prev?.flatMap((b) => b.lines.map((l) => l.text)));
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  const nodes = new Map<number, N>(blocks.map((b) => [b.id, {
    b, rank: 0, x: 0, up: [], down: [],
    w: Math.max(9, ...b.lines.map((l) => l.text.length)) * CH + PAD * 2,
    h: (b.lines.length + 1) * LH + PAD * 1.4,
  }]));
  const forward: [N, N][] = [];
  const back: [N, N][] = [];
  for (const b of blocks) for (const s of b.succs) (order.get(s)! > order.get(b.id)! ? forward : back).push([nodes.get(b.id)!, nodes.get(s)!]);
  // Los bloques vienen en postorden inverso, así que basta una pasada para el rango.
  for (const b of blocks) for (const [p, s] of forward) if (p.b === b) s.rank = Math.max(s.rank, p.rank + 1);

  const layers: N[][] = [];
  for (const n of nodes.values()) (layers[n.rank] ??= []).push(n);
  const wires: N[][] = forward.map(([a, z]) => {
    const chain = [a];
    for (let r = a.rank + 1; r < z.rank; r++) { const d: N = { rank: r, x: 0, w: 14, h: 0, up: [], down: [] }; layers[r].push(d); chain.push(d); }
    chain.push(z);
    for (let i = 1; i < chain.length; i++) { chain[i - 1].down.push(chain[i]); chain[i].up.push(chain[i - 1]); }
    return chain;
  });

  const pack = (l: N[]) => { let x = 0; for (const n of l) { n.x = x + n.w / 2; x += n.w + GAP_X; } for (const n of l) n.x -= (x - GAP_X) / 2; };
  layers.forEach(pack);
  const mean = (ns: N[], d: number) => (ns.length ? ns.reduce((s, n) => s + n.x, 0) / ns.length : d);
  for (let sweep = 0; sweep < 8; sweep++) {
    const down = sweep % 2 === 0;
    for (const l of down ? layers : [...layers].reverse()) {
      const want = new Map(l.map((n) => [n, mean(down ? n.up : n.down, n.x)]));
      l.sort((a, b) => want.get(a)! - want.get(b)!);
      pack(l);
    }
  }
  for (let it = 0; it < 24; it++)
    for (const l of it % 2 ? layers : [...layers].reverse()) {
      const want = l.map((n) => mean([...n.up, ...n.down], n.x));
      // Empuja a la derecha y a la izquierda, y promedia: respeta separaciones sin sesgo.
      const R: number[] = [], L: number[] = [];
      l.forEach((n, i) => { R[i] = i ? Math.max(want[i], R[i - 1] + (l[i - 1].w + n.w) / 2 + GAP_X) : want[i]; });
      for (let i = l.length; i--;) L[i] = i < l.length - 1 ? Math.min(want[i], L[i + 1] - (l[i + 1].w + l[i].w) / 2 - GAP_X) : want[i];
      l.forEach((n, i) => { n.x = (R[i] + L[i]) / 2; });
    }

  const top: number[] = [];
  let y = 24;
  layers.forEach((l, i) => { top[i] = y; y += Math.max(...l.map((n) => n.h)) + GAP_Y; });
  const all = layers.flat();
  const minX = Math.min(...all.map((n) => n.x - n.w / 2)) - 24;
  const right = Math.max(...all.map((n) => n.x + n.w / 2));
  const W = right - minX + 30 + back.length * 14;
  const X = (x: number) => (x - minX).toFixed(1);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

  const paths = wires.map((c) => {
    let d = `M${X(c[0].x)} ${top[c[0].rank] + c[0].h}`;
    for (let i = 1; i < c.length; i++) {
      const y0 = i === 1 ? top[c[0].rank] + c[0].h : top[c[i - 1].rank] + Math.max(...layers[c[i - 1].rank].map((n) => n.h));
      const y1 = top[c[i].rank];
      if (i > 1) d += `L${X(c[i - 1].x)} ${y0}`;
      const m = (y1 - (y1 - y0 > GAP_Y ? GAP_Y : y1 - y0) / 2).toFixed(1);
      d += `C${X(c[i - 1].x)} ${m} ${X(c[i].x)} ${m} ${X(c[i].x)} ${y1}`;
    }
    return `<path d="${d}"/>`;
  });
  back.forEach(([a, z], i) => {
    const x = +X(right) + 14 + i * 14;
    const y0 = top[a.rank] + a.h, y1 = top[z.rank] + 14;
    paths.push(`<path class="back" d="M${X(a.x)} ${y0}V${y0 + 12}H${x}V${y1}H${X(z.x + z.w / 2)}"/>`);
  });
  const boxes = [...nodes.values()].map((n) => {
    const x0 = +X(n.x - n.w / 2);
    const y0 = top[n.rank];
    const rows = n.b!.lines.map((l, i) => {
      const ry = y0 + PAD * .7 + (i + 1) * LH;
      const cls = prev && !seen.has(l.text) ? 'new' : '';
      return `${cls || l.line > 0 ? `<rect class="row ${cls}" data-line="${l.line}" x="${x0 + 4}" y="${ry}" width="${n.w - 8}" height="${LH}"/>` : ''}<text class="${l.term ? 'term' : ''}" x="${x0 + PAD}" y="${ry + 13}">${esc(l.text)}</text><rect class="hit" data-hover="${l.line}" x="${x0}" y="${ry}" width="${n.w}" height="${LH}"/>`;
    }).join('');
    return `<g class="${n.b!.loop ? 'loop' : ''}"><rect class="box" x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="3"/></g><text class="head" x="${x0 + PAD}" y="${y0 + PAD * .7 + 12}">b${n.b!.id}</text>${rows}`;
  });
  const H = Math.max(...[...nodes.values()].map((n) => top[n.rank] + n.h)) + 36;
  el.innerHTML = `<svg width="${W.toFixed(0)}" height="${H.toFixed(0)}" role="img" aria-label="CFG">${paths.join('')}${boxes.join('')}</svg>`;
  el.onpointerover = (e) => { const l = (e.target as Element).getAttribute('data-hover'); on.hover(l ? +l : 0); };
  el.onpointerleave = () => on.hover(0);
  // La entrada queda centrada aunque el grafo sea más ancho que la ventana.
  const entry = nodes.get(blocks[0].id)!;
  el.scrollTo({ left: +X(entry.x) - el.clientWidth / 2, top: 0 });
}
