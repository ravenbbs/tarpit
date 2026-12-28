import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  plugins: [{
    // Sin `crossorigin` la página también carga dentro de un marco aislado o desde un CDN sin CORS.
    name: 'sin-crossorigin', enforce: 'post',
    transformIndexHtml: (html) => html.replace(/ crossorigin/g, ''),
  }],
  test: { include: ['test/**/*.test.ts'] },
});
