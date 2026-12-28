import { describe, expect, it } from 'vitest';
import { compile } from '../src/compiler';
import { EXAMPLES } from '../src/examples';
import { errors, main, run } from './helpers';

describe('semántica', () => {
  it('respeta precedencia y asociatividad', () => {
    expect(main('print(2 + 3 * 4 - 10 / 3 % 2, 1 << 2 + 1, 7 - 2 - 1);')).toBe('13 8 4');
  });
  it('desborda en 32 bits', () => {
    expect(main('print(2147483647 + 1, 65536 * 65536, 0xffffffff);')).toBe('-2147483648 0 -1');
  });
  it('acepta literales enteros donde va un float, pero no variables', () => {
    expect(main('let x = 1.5; print(x * 2, x < 2);')).toBe('3.0 true');
    expect(errors('fn main() { let n = 2; print(1.5 * n); }')[0]).toMatch(/mezcla float con int/);
  });
  it('evalúa && y || en cortocircuito', () => {
    expect(run('fn f(s: int) -> bool { print("f", s); return true; } fn main() { print(false && f(1), true || f(2), true && f(3)); }')).toBe('f 3\nfalse true true');
  });
  it('for evalúa el límite una vez y admite break y continue', () => {
    expect(main('var n = 5; var s = 0; for i in 0..n { n = 100; if i == 1 { continue; } if i == 4 { break; } s += i; } print(s, n);')).toBe('5 100');
  });
  it('resuelve sombras de variables por ámbito', () => {
    expect(main('let x = 1; if true { let x = 2; print(x); } print(x);')).toBe('2\n1');
  });
  it('intercambia variables en un bucle sin perder valores (copia paralela de phi)', () => {
    expect(main('var a = 0; var b = 1; for i in 0..10 { let t = a + b; a = b; b = t; } print(a, b);')).toBe('55 89');
    expect(main('var a = 1; var b = 2; for i in 0..3 { let t = a; a = b; b = t; } print(a, b);')).toBe('2 1');
  });
  it('soporta recursión', () => {
    expect(run('fn fib(n: int) -> int { if n < 2 { return n; } return fib(n-1) + fib(n-2); } fn main() { print(fib(20)); }')).toBe('6765');
  });
  it('ejecuta los globales en orden', () => {
    expect(run('let a = 3; let b = a * 2; var c = new int[b]; fn main() { c[5] = b; print(len(c), c[5]); }')).toBe('6 6');
  });
});

describe('trampas', () => {
  it('informa de la línea al salirse de un arreglo', () => {
    expect(run('fn main() {\n let a = new int[3];\n var i = 3;\n a[i] = 1;\n}')).toBe('trampa:bounds@4');
  });
  it('no borra una división por cero aunque no se use el resultado', () => {
    expect(main('var z = 0; let q = 1 / z; print("no llega");')).toBe('trampa:div');
  });
  it('no adelanta una trampa que está dentro de un bucle', () => {
    expect(main('var z = 0; for i in 0..3 { print(i); if i == 1 { print(5 / z); } }')).toBe('0\n1\ntrampa:div');
  });
  it('corta las reservas imposibles', () => {
    expect(main('var n = -1; let a = new int[n];')).toBe('trampa:memory@1');
  });
});

describe('diagnósticos', () => {
  it('sugiere el nombre más parecido', () => {
    expect(errors('fn main() { let color = 1; print(colr); }')).toEqual(['1: No existe «colr». ¿Quisiste decir «color»?']);
  });
  it('sigue tras un error de sintaxis y encuentra el siguiente', () => {
    expect(errors('fn main() {\n let a = ;\n let b = 2\n print(b);\n}')).toHaveLength(2);
  });
  it('protege las variables fijas', () => {
    expect(errors('fn main() { let a = 1; a = 2; }')[0]).toMatch(/Declárala con var/);
  });
  it('exige return en todos los caminos', () => {
    expect(errors('fn f(x: int) -> int { if x > 0 { return 1; } } fn main() {}')[0]).toMatch(/puede terminar sin devolver/);
  });
  it('nunca se cae con entradas rotas', () => {
    const src = EXAMPLES[0].code;
    for (let i = 0; i < src.length; i += 7) compile(src.slice(0, i) + src.slice(i + 5));
  });
});

describe('optimizador', () => {
  const ir = (src: string) => compile(src, { stages: true }).stages.at(-1)!;
  const text = (src: string, fn = 'main') => ir(src).fns.get(fn)!.flatMap((b) => b.lines.map((l) => l.text)).join('\n');

  it('pliega constantes, incluidos los globales', () => {
    expect(text('let N = 6; fn main() { print(N * 7); }')).toContain('host print_int 42');
  });
  it('convierte multiplicaciones por potencias de dos en desplazamientos', () => {
    expect(text('var x = 3; fn main() { print(x * 8); }')).toContain('shl');
  });
  it('quita la comprobación de límites en for i in 0..len(a)', () => {
    expect(text('fn main() { let a = new int[64]; for i in 0..len(a) { a[i] = i; } print(a[3]); }')).not.toContain('check');
  });
  it('no usa el límite de un arreglo para otro más corto', () => {
    expect(main('let a = new int[8]; let b = new int[5]; for i in 0..len(a) { b[i] = 1; } print(1);')).toBe('trampa:bounds@1');
    expect(run('var n = 5; fn main() { let a = new int[n + 3]; let b = new int[n]; for i in 0..len(a) { b[i] = 1; } }')).toBe('trampa:bounds@1');
  });
  it('conserva la comprobación cuando el índice no es demostrable', () => {
    expect(text('var k = 3; fn main() { let a = new int[64]; print(a[k]); }')).toContain('check');
  });
  it('no inserta funciones recursivas', () => {
    expect(ir('fn f(n: int) -> int { if n < 1 { return 0; } return f(n - 1); } fn main() { print(f(3)); }').fns.has('f')).toBe(true);
  });
  it('reduce todos los ejemplos', () => {
    for (const e of EXAMPLES) {
      const { stages } = compile(e.code, { stages: true });
      expect(stages.at(-1)!.cost, e.id).toBeLessThan(stages[0].cost);
    }
  });
});

describe('ejemplos', () => {
  it.each(EXAMPLES)('$id produce módulos válidos', ({ code }) => {
    for (const optimize of [false, true]) {
      const c = compile(code, { optimize, verify: true });
      expect(c.diags).toEqual([]);
      expect(WebAssembly.validate(c.bytes!)).toBe(true);
    }
  });
});
