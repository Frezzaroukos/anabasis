import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { MARK_TRANSFORM, readMark } from './src/lib/brandIcon.ts';
import { landing } from './vite.landing.ts';

/** Μέσα στο Tauri τα αρχεία είναι ήδη τοπικά: ούτε service worker, ούτε landing. */
const desktop = Boolean(process.env.TAURI_ENV_PLATFORM);
const page = (name: string) => path.resolve(import.meta.dirname, name);

/** Το σήμα μέσα στο HTML, για την οθόνη που φαίνεται όσο κατεβαίνει η εφαρμογή. */
function bootMark(): Plugin {
  const { letter, route } = readMark(readFileSync(page('branding/logo-v2/mark.svg'), 'utf8'));
  return {
    name: 'anabasis-boot-mark',
    transformIndexHtml: (html) =>
      html.replace(
        '%MARK%',
        `<svg viewBox="0 0 64 64"><g transform="${MARK_TRANSFORM}"><path fill="currentColor" d="${letter}"/>` +
          `<path fill="hsl(var(--route, 255 86% 59%))" d="${route}"/></g></svg>`,
      ),
  };
}

/**
 * Τα scripts έξω από το bundle παίρνουν στο build όνομα με hash, όπως όλα τα άλλα. Με σταθερό όνομα, το Cloudflare έδινε το παλιό για πενήντα μέρες.
 */
function initScripts(): Plugin {
  const scripts = ['theme-init', 'demo-init', 'landing-init', 'rescue'].map((name) => {
    const source = readFileSync(page(`public/${name}.js`), 'utf8');
    const hash = createHash('sha256').update(source).digest('hex').slice(0, 8);
    return { from: `src="/${name}.js"`, fileName: `assets/${name}-${hash}.js`, source };
  });
  return {
    name: 'anabasis-init-scripts',
    apply: 'build',
    buildStart() {
      for (const { fileName, source } of scripts) this.emitFile({ type: 'asset', fileName, source });
    },
    transformIndexHtml: (html) =>
      scripts.reduce((out, { from, fileName }) => out.replaceAll(from, `src="/${fileName}"`), html),
  };
}

const LANDING = /\/(src\/landing|en|el)\//;

/** Τα αρχεία του landing: όσα θέλει στο άνοιγμα, και όσα ξυπνούν όταν τα φτάσεις. */
const OPENING = [page('en/index.html'), page('el/index.html')];
const ISLANDS = [page('src/landing/islands.tsx')];

type ImportsOf = (id: string) => { importedIds: readonly string[] } | null;

/** Φτάνει κανείς στο `id` από αυτά τα αρχεία, χωρίς να περιμένει δυναμικό import; */
function reaches(from: string[], id: string, importsOf: ImportsOf): boolean {
  const files = new Set(from);
  for (const file of files) importsOf(file)?.importedIds.forEach((next) => files.add(next));
  return files.has(id);
}

export default defineConfig({
  plugins: [
    react(),
    bootMark(),
    initScripts(),
    !desktop && landing(),
    !desktop &&
      VitePWA({
        // Την εγγραφή και τη στιγμή της αλλαγής τις κρατά το src/lib/pwa.ts.
        injectRegister: false,
        manifest: {
          id: '/',
          start_url: '/',
          name: 'Anabasis: weighted calisthenics log',
          short_name: 'Anabasis',
          description:
            'Every workout, one step. A training log for weighted calisthenics that works offline and on every device.',
          lang: 'en',
          theme_color: '#A9B9EA',
          background_color: '#C9C9EE',
          display: 'standalone',
          categories: ['health', 'fitness', 'sports'],
          icons: [
            { src: '/pwa-192x192.png?v=5', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/pwa-512x512.png?v=5', sizes: '512x512', type: 'image/png', purpose: 'any' },
            // Ξεχωριστό maskable: το Android κόβει κύκλο — το σήμα είναι μικρότερο εκεί.
            { src: '/pwa-maskable-512.png?v=5', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            { name: 'Calendar', url: '/calendar' },
            { name: 'Progress', url: '/progress' },
            { name: 'Friends', url: '/friends' },
          ],
          // Με αυτά το Chrome δείχνει προεπισκόπηση πριν από την εγκατάσταση.
          screenshots: [
            { src: '/screenshots/mobile-dashboard.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Every workout is a step up a real mountain' },
            { src: '/screenshots/mobile-calendar.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Every workout on the calendar' },
            { src: '/screenshots/mobile-skills.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Every skill is a ladder' },
            { src: '/screenshots/desktop-dashboard.png', sizes: '1920x1200', type: 'image/png', form_factor: 'wide', label: 'Anabasis on a computer' },
            { src: '/screenshots/desktop-calendar.png', sizes: '1920x1200', type: 'image/png', form_factor: 'wide', label: 'The calendar on a large screen' },
          ],
        },
        workbox: {
          clientsClaim: true,
          importScripts: ['/sw-takeover.js'],
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          // Ό,τι δεν χρειάζεται η εφαρμογή χωρίς σύνδεση.
          globIgnores: [
            'en/**',
            'el/**',
            'theme-init.js',
            'demo-init.js',
            'rescue.js',
            '**/landing-init*.js',
            'screenshots/**',
            'og*.png',
            'sw-takeover.js',
          ],
          navigateFallbackDenylist: [/^\/api\//, /^\/(en|el)(\/|$)/, /^\/landing\.html/],
        },
      }),
  ].filter(Boolean),
  resolve: {
    alias: {
      '@': page('src'),
    },
  },
  build: {
    // Production CSP only permits same-origin fonts; embedded data: fonts
    // otherwise fail silently (including Greek glyph subsets).
    assetsInlineLimit: 0,
    rollupOptions: {
      input: desktop
        ? page('index.html')
        : { app: page('index.html'), en: page('en/index.html'), el: page('el/index.html') },
      output: {
        codeSplitting: {
          groups: [
            // Το cn() χρειάζεται τα τρία μικρά σε κάθε σελίδα. Χωρίς σταθερή θέση
            // καταλήγουν δίπλα στο recharts, και κάθε σελίδα κατεβάζει και τα γραφήματα.
            {
              name: 'react',
              test: /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|clsx|class-variance-authority|tailwind-merge)\//,
              priority: 2,
            },
            { name: 'recharts', test: /node_modules\/(recharts|d3-)/, priority: 1 },
            // Όσα θέλει και το landing μένουν χωριστά, αλλιώς ο επισκέπτης του θα κατέβαζε
            // όλη την εφαρμογή.
            {
              name: (id, bundle) =>
                !LANDING.test(id) && reaches(OPENING, id, (file) => bundle.getModuleInfo(file))
                  ? 'shared'
                  : null,
              debugName: 'shared',
              priority: 1,
            },
            {
              name: (id, bundle) =>
                !LANDING.test(id) && reaches(ISLANDS, id, (file) => bundle.getModuleInfo(file))
                  ? 'common'
                  : null,
              debugName: 'common',
              tags: ['$initial'],
            },
            // Ό,τι χρειάζεται για να ανοίξει η εφαρμογή κατεβαίνει μαζί, όχι σε είκοσι
            // μικρά αρχεία.
            { name: 'app', test: (id) => !LANDING.test(id), tags: ['$initial'] },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
    // Same-origin όπως στην παραγωγή. Προσοχή: χωρίς ANABASIS_API το dev server
    // μιλά με τη ΖΩΝΤΑΝΗ βάση· για δοκιμές δώσε έναν δικό σου server.
    proxy: { '/api': process.env.ANABASIS_API ?? 'http://localhost:8121' },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 15_000,
  },
});
