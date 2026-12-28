/** Mensaje en los dos idiomas de la interfaz. */
export interface Msg { es: string; en: string }
export interface Diag { from: number; to: number; line: number; msg: Msg }

export const msg = (es: string, en: string): Msg => ({ es, en });

/** Distancia de edición, para sugerir «¿quisiste decir…?». */
export function nearest(name: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestD = Math.max(1, Math.floor(name.length / 3)) + 1;
  for (const c of candidates) {
    let row = Array.from({ length: c.length + 1 }, (_, i) => i);
    for (let i = 1; i <= name.length; i++) {
      const next = [i];
      for (let j = 1; j <= c.length; j++)
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (name[i - 1] === c[j - 1] ? 0 : 1));
      row = next;
    }
    if (row[c.length] < bestD) { bestD = row[c.length]; best = c; }
  }
  return best;
}
