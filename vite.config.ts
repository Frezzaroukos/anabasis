import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
import { landing } from './vite.landing';

/** Μέσα στο Tauri τα αρχεία είναι ήδη τοπικά: ούτε service worker, ούτε landing. */
const desktop = Boolean(process.env.TAURI_ENV_PLATFORM);
const page = (name: string) => path.resolve(__dirname, name);

export default defineConfig({
  plugins: [
    react(),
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
            'Every skill is a ladder. A training log for weighted calisthenics that works offline and on every device.',
          lang: 'en',
          theme_color: '#FCFCFD',
          background_color: '#FCFCFD',
          display: 'standalone',
          categories: ['health', 'fitness', 'sports'],
          icons: [
            { src: '/pwa-192x192.png?v=3', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/pwa-512x512.png?v=3', sizes: '512x512', type: 'image/png', purpose: 'any' },
            // Ξεχωριστό maskable: το Android κόβει κύκλο — το σήμα είναι μικρότερο εκεί.
            { src: '/pwa-maskable-512.png?v=3', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            { name: 'Calendar', url: '/calendar' },
            { name: 'Progress', url: '/progress' },
            { name: 'Skills', url: '/skills' },
          ],
          // Με αυτά το Chrome δείχνει προεπισκόπηση πριν από την εγκατάσταση.
          screenshots: [
            { src: '/screenshots/mobile-dashboard.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Your progress at a glance' },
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
            'landing-init.js',
            'press/**',
            'screenshots/**',
            'og.*',
            'sw-takeover.js',
            '**/*-{cyrillic,cyrillic-ext,vietnamese}-*.woff2',
          ],
          navigateFallbackDenylist: [/^\/api\//, /^\/(en|el)(\/|$)/, /^\/landing\.html/],
        },
      }),
  ].filter(Boolean),
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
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
        // Το recharts + d3 είναι το βαρύτερο dependency· δικό του chunk ώστε
        // να cache-άρεται ξεχωριστά και να μη φουσκώνει το κύριο bundle.
        manualChunks(id: string) {
          // Μικρά utils που χρησιμοποιεί το `cn()` (utils.ts) ΠΑΝΤΟΥ, eager:
          // δέσ' τα στο σταθερό 'react' chunk. Αλλιώς, επειδή το recharts
          // εξαρτάται κι αυτό από το clsx, το clsx απορροφιόταν μέσα στο
          // recharts chunk — και το `cn()` έσερνε ΟΛΟ το recharts (~107KB gz)
          // σε κάθε σελίδα, ακόμη κι εκεί που δεν υπάρχει γράφημα.
          if (
            id.includes('node_modules/clsx') ||
            id.includes('node_modules/class-variance-authority') ||
            id.includes('node_modules/tailwind-merge')
          ) {
            return 'react';
          }
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3')) {
            return 'recharts';
          }
          if (
            id.includes('node_modules/react-dom') ||
            id.includes('node_modules/react-router') ||
            id.includes('node_modules/react/')
          ) {
            return 'react';
          }
          return undefined;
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
