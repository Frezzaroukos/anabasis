import path from 'node:path';
import { defineConfig } from 'vite';

/** Η σελίδα «μετακομίσαμε» στο παλιό αντίγραφο του GitHub Pages. Βλ. pages/main.ts. */
export default defineConfig({
  root: path.resolve(__dirname, 'pages'),
  base: '/anabasis/',
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: { outDir: path.resolve(__dirname, 'dist-pages'), emptyOutDir: true },
});
