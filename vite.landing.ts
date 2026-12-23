import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer, type Plugin, type ViteDevServer } from 'vite';

const PAGE = /\/(en|el)\/index\.html$/;

/**
 * Το landing γράφεται σε React, αλλά φτάνει στον επισκέπτη ως έτοιμο HTML: μία
 * σελίδα ανά γλώσσα, που φαίνεται αμέσως και χωρίς JavaScript.
 */
export function landing(): Plugin {
  /** Στο build δεν υπάρχει dev server, άρα ανοίγει ένας για όσο γράφονται οι σελίδες. */
  let builder: Promise<ViteDevServer> | undefined;
  const openBuilder = () =>
    (builder ??= createServer({
      configFile: false,
      root: fileURLToPath(new URL('.', import.meta.url)),
      logLevel: 'error',
      appType: 'custom',
      server: { middlewareMode: true, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
      plugins: [react()],
      resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    }));

  return {
    name: 'anabasis-landing',
    transformIndexHtml: {
      order: 'pre',
      async handler(html, { path, server }) {
        const language = PAGE.exec(path)?.[1];
        if (!language) return html;
        const page = await (server ?? (await openBuilder())).ssrLoadModule('/src/landing/render.tsx');
        return (page.render as (language: string) => string)(language);
      },
    },
    async buildEnd() {
      await (await builder)?.close();
      builder = undefined;
    },
  };
}
