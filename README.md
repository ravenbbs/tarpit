# Tarpit

Un compilador de un lenguaje pequeño con tipos a WebAssembly, escrito desde cero en TypeScript. Corre entero en el navegador y enseña en qué se convierte tu programa en cada fase.

**[Abrir la demostración](https://juliocondor.vercel.app/tarpit)**

![El trazador de rayos de ejemplo, compilado y ejecutándose](docs/portada.jpg)

> **In English.** Tarpit is a from-scratch compiler from a small typed language to WebAssembly: Pratt parser with error recovery, type checker with suggestions, SSA construction, nine optimization passes, structured control-flow recovery and its own binary encoder. No LLVM, no Binaryen. Every phase is visible in the browser. It is tested by differential fuzzing: random programs must behave the same in an interpreter and in Wasm, with and without optimizations. The interface is available in English.

## Qué hay dentro

```mermaid
flowchart LR
  A[Texto] --> B[Tokens] --> C[Árbol] --> D[Tipos] --> E[SSA] --> F[Pases] --> G[Wasm]
  E -.-> H[Intérprete]
  F -.-> H
  H -. "mismo resultado" .- G
```

| Fase | Archivo | Cómo |
|---|---|---|
| Análisis | `lexer.ts`, `parser.ts` | Pratt; tras un error sigue leyendo para avisar de los demás |
| Tipos | `check.ts` | Mensajes con «¿Quisiste decir…?» y la corrección concreta |
| Representación | `ir.ts`, `build.ts` | SSA construida directamente del árbol (Braun y otros, 2013) |
| Optimización | `passes.ts` | Ramas, constantes, globales, código muerto, inserción de funciones, funciones sin uso, repetidos, bucles y límites de arreglos |
| Emisión | `wasm.ts` | Bloques y bucles recuperados del grafo (Ramsey, 2022), y codificador binario propio |
| Referencia | `interp.ts` | Un intérprete de la representación intermedia, para comparar |

La única dependencia de ejecución aparte de las tipografías es CodeMirror, el editor de texto. El compilador no usa ninguna.

![El grafo de control tras cada pase](docs/grafo.jpg)

## Cómo sé que funciona

Cada ejecución de las pruebas genera 2,000 programas al azar y los corre por cuatro caminos: interpretado y en Wasm, con y sin optimizar. Los cuatro deben imprimir lo mismo y fallar en la misma línea. Además, para uno de cada ocho se compara el resultado después de cada pase por separado.

Para saber si esas pruebas detectan errores metí seis a propósito, uno por uno. La primera versión del generador dejó escapar varios de límites de arreglos, así que la reforcé hasta que los detectó todos.

```bash
npm install
npm run dev
npm test                 # unos 15 segundos
FUZZ=20000 npm test      # pasada larga
```

## Mediciones y límites

Un fotograma del trazador de rayos, en Chromium sobre una máquina virtual:

| | ms |
|---|---|
| Intérprete | 2,657 |
| Wasm sin optimizar | 3.1 |
| Wasm optimizado | 2.9 |

Mis optimizaciones mejoran poco ese ejemplo, porque el navegador vuelve a optimizar el Wasm al cargarlo. En el Juego de la vida se nota más (de 3.1 a 1.4 ms en Node) y en Mandelbrot no hay mejora. La página tiene un botón para medirlo en tu equipo.

- Los tipos son `int`, `float`, `bool` y arreglos de números. No hay cadenas ni estructuras.
- La memoria de los arreglos no se libera hasta volver a ejecutar.
- Los bucles infinitos se cortan a los seis segundos.

## Referencias

- Braun y otros, [*Simple and Efficient Construction of Static Single Assignment Form*](https://link.springer.com/chapter/10.1007/978-3-642-37051-9_6), 2013
- Ramsey, [*Beyond Relooper*](https://dl.acm.org/doi/10.1145/3547621), 2022

Licencia MIT.
