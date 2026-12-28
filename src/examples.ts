export interface Example { id: string; es: string; en: string; code: string }

export const EXAMPLES: Example[] = [
  { id: 'esferas', es: 'Trazador de rayos', en: 'Ray tracer', code: `// Tres esferas sobre un suelo a cuadros, con sombras y reflejos.
let ex = new float[3];
let ey = new float[3];
let ez = new float[3];
let er = new float[3];

fn main() {
  er[0] = 1.0; er[1] = 0.6; er[2] = 0.45;
}

// Distancia hasta la esfera i, o -1 si el rayo no la toca.
fn hit(i: int, ox: float, oy: float, oz: float, dx: float, dy: float, dz: float) -> float {
  let px = ox - ex[i];
  let py = oy - ey[i];
  let pz = oz - ez[i];
  let b = px * dx + py * dy + pz * dz;
  let c = px * px + py * py + pz * pz - er[i] * er[i];
  let disc = b * b - c;
  if disc < 0 { return -1.0; }
  return -b - sqrt(disc);
}

fn trace(sx: float, sy: float, t: float) -> int {
  var ox = 0.0; var oy = 0.4; var oz = -4.2;
  let n = sqrt(sx * sx + sy * sy + 2.6);
  var dx = sx / n; var dy = sy / n; var dz = 1.612 / n;
  var r = 0.0; var g = 0.0; var b = 0.0;
  var weight = 1.0;

  for bounce in 0..4 {
    var best = 1000.0;
    var who = -1;
    for i in 0..3 {
      let d = hit(i, ox, oy, oz, dx, dy, dz);
      if d > 0.001 && d < best { best = d; who = i; }
    }
    let floorD = (-1.0 - oy) / dy;
    if dy < 0 && floorD < best && floorD > 0.001 {
      let x = ox + dx * floorD;
      let z = oz + dz * floorD;
      var light = 1.0;
      for i in 0..3 {
        if hit(i, x, -1.0, z, 0.48, 0.80, -0.36) > 0.001 { light = 0.35; }
      }
      let check = (int(floor(x)) + int(floor(z))) & 1;
      let fade = 1.0 / (1.0 + floorD * floorD * 0.012);
      let tone = (0.25 + float(check) * 0.6) * light * fade * weight;
      r += tone * 1.0; g += tone * 0.78; b += tone * 0.42;
      break;
    }
    if who < 0 {
      let sky = 0.5 + dy * 0.9;
      r += weight * (0.95 - sky * 0.55);
      g += weight * (0.62 - sky * 0.10);
      b += weight * (0.42 + sky * 0.35);
      break;
    }
    ox += dx * best; oy += dy * best; oz += dz * best;
    let nx = (ox - ex[who]) / er[who];
    let ny = (oy - ey[who]) / er[who];
    let nz = (oz - ez[who]) / er[who];
    let diff = max(0.0, nx * 0.48 + ny * 0.80 - nz * 0.36);
    let own = weight * 0.45 * (0.2 + diff);
    r += own * (0.9 - 0.3 * float(who));
    g += own * (0.25 + 0.3 * float(who));
    b += own * (0.2 + 0.35 * float(who));
    let k = 2.0 * (dx * nx + dy * ny + dz * nz);
    dx -= k * nx; dy -= k * ny; dz -= k * nz;
    let spec = max(0.0, dx * 0.48 + dy * 0.80 - dz * 0.36);
    let shine = weight * pow(spec, 60.0);
    r += shine; g += shine; b += shine;
    weight *= 0.6;
  }
  return rgb(r, g, b);
}

fn frame(t: float) {
  ex[1] = cos(t) * 1.9;        ey[1] = -0.4; ez[1] = sin(t) * 1.9;
  ex[2] = cos(t * 1.7) * -1.5; ey[2] = 0.5 + sin(t * 2.0) * 0.5; ez[2] = sin(t * 1.7) * -1.5;
  for y in 0..HEIGHT {
    for x in 0..WIDTH {
      let sx = (float(x) - 160.0) / 110.0;
      let sy = (100.0 - float(y)) / 110.0;
      plot(x, y, trace(sx, sy, t));
    }
  }
}
` },
  { id: 'fuego', es: 'Fuego', en: 'Fire', code: `// El efecto de fuego clásico: cada celda toma calor de las de abajo.
let heat = new float[WIDTH * (HEIGHT + 2)];

fn palette(h: float) -> int {
  return rgb(h * 1.9, h * h * 1.5, h * h * h * 1.1);
}

fn frame(t: float) {
  let base = WIDTH * HEIGHT;
  for x in 0..WIDTH * 2 {
    let wave = 0.55 + 0.45 * sin(float(x % WIDTH) * 0.05 + t * 1.3);
    heat[base + x] = random() * (0.8 + wave * 0.65);
  }
  for y in 0..HEIGHT {
    for x in 1..WIDTH - 1 {
      let below = (y + 1) * WIDTH + x;
      let sum = heat[below - 1] + heat[below] + heat[below + 1] + heat[min(below + WIDTH, len(heat) - 1)];
      let h = max(0.0, sum * 0.2494 - 0.0012);
      heat[y * WIDTH + x] = h;
      plot(x, y, palette(h));
    }
  }
}
` },
  { id: 'mandelbrot', es: 'Mandelbrot', en: 'Mandelbrot', code: `// Un acercamiento continuo al conjunto de Mandelbrot.
let LIMIT = 160;

fn escape(cx: float, cy: float) -> float {
  var x = 0.0;
  var y = 0.0;
  var i = 0;
  while i < LIMIT && x * x + y * y < 64 {
    let nx = x * x - y * y + cx;
    y = 2.0 * x * y + cy;
    x = nx;
    i += 1;
  }
  if i == LIMIT { return 0.0; }
  // Suaviza las bandas de color.
  return float(i) + 1.0 - log(log(x * x + y * y) / 2.0) / log(2.0);
}

fn frame(t: float) {
  let zoom = pow(0.5, 5.0 - 5.0 * cos(t * 0.25)) * 0.011;
  for py in 0..HEIGHT {
    for px in 0..WIDTH {
      let cx = -0.743643 + float(px - 160) * zoom;
      let cy = 0.131825 + float(py - 100) * zoom;
      let n = escape(cx, cy);
      if n == 0 {
        plot(px, py, rgb(0.07, 0.05, 0.09));
      } else {
        let a = n * 0.13 + t * 0.4;
        plot(px, py, rgb(0.62 + 0.38 * cos(a), 0.45 + 0.35 * cos(a + 0.9), 0.38 + 0.36 * cos(a + 2.1)));
      }
    }
  }
}
` },
  { id: 'vida', es: 'Juego de la vida', en: 'Game of life', code: `// El juego de la vida de Conway, con estela para las celdas que mueren.
let N = WIDTH * HEIGHT;
let cells = new int[N];
let next = new int[N];
let trail = new float[N];

fn main() {
  seed = 2026;
  for i in 0..N {
    if random() < 0.22 { cells[i] = 1; }
  }
}

fn at(x: int, y: int) -> int {
  return cells[((y + HEIGHT) % HEIGHT) * WIDTH + (x + WIDTH) % WIDTH];
}

fn frame(t: float) {
  for y in 0..HEIGHT {
    for x in 0..WIDTH {
      let n = at(x - 1, y - 1) + at(x, y - 1) + at(x + 1, y - 1)
            + at(x - 1, y) + at(x + 1, y)
            + at(x - 1, y + 1) + at(x, y + 1) + at(x + 1, y + 1);
      let i = y * WIDTH + x;
      if n == 3 || (n == 2 && cells[i] == 1) { next[i] = 1; } else { next[i] = 0; }
    }
  }
  for i in 0..N {
    cells[i] = next[i];
    if cells[i] == 1 { trail[i] = 1.0; } else { trail[i] *= 0.94; }
    let v = trail[i];
    if cells[i] == 1 { screen[i] = rgb(1.0, 0.93, 0.7); }
    else { screen[i] = rgb(0.13 + v * 0.65, 0.1 + v * 0.22, 0.16 + v * 0.18); }
  }
}
` },
  { id: 'primos', es: 'Criba de primos', en: 'Prime sieve', code: `// Sin gráficos: la criba de Eratóstenes y un poco de aritmética.
fn sieve(limit: int) -> int {
  let composite = new int[limit + 1];
  var count = 0;
  for n in 2..limit + 1 {
    if composite[n] == 0 {
      count += 1;
      if n <= 46340 {
        var k = n * n;
        while k <= limit {
          composite[k] = 1;
          k += n;
        }
      }
    }
  }
  return count;
}

fn gcd(a: int, b: int) -> int {
  if b == 0 { return a; }
  return gcd(b, a % b);
}

fn main() {
  var limit = 10;
  while limit <= 1000000 {
    let n = sieve(limit);
    let guess = float(limit) / log(float(limit));
    print("primos hasta", limit, "=", n, " estimado:", int(guess));
    limit *= 10;
  }
  print("mcd(3528, 3780) =", gcd(3528, 3780));
}
` },
];
