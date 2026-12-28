/** Biblioteca estándar, escrita en el propio lenguaje y compilada junto al programa. */
export const PRELUDE = `
let WIDTH = 320;
let HEIGHT = 200;
let PI = 3.141592653589793;
let screen = new int[WIDTH * HEIGHT];
var seed = 1;

fn channel(x: float) -> int { return int(max(0.0, min(1.0, x)) * 255.0); }
fn rgb(r: float, g: float, b: float) -> int {
  return channel(r) | channel(g) << 8 | channel(b) << 16 | 0xff000000;
}
fn plot(x: int, y: int, color: int) {
  if x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT { screen[y * WIDTH + x] = color; }
}
fn clear(color: int) { for i in 0..len(screen) { screen[i] = color; } }
fn random() -> float {
  seed = seed * 1103515245 + 12345;
  return float((seed >> 8) & 0xffff) / 65536.0;
}
`;
export const PRELUDE_NAMES = ['WIDTH', 'HEIGHT', 'PI', 'screen', 'seed', 'rgb', 'plot', 'clear', 'random'];
