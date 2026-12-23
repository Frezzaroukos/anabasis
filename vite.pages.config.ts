import path from 'node:path';
import { defineConfig } from 'vite';

/** Η σελίδα «μετακομίσαμε» στο παλιό αντίγραφο του GitHub Pages. Βλ. pages/main.ts. */
export default defineConfig({
  root: path.resolve(import.meta.dirname, 'pages'),
  base: '/anabasis/',
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: { outDir: path.resolve(import.meta.dirname, 'dist-pages'), emptyOutDir: true },
});
