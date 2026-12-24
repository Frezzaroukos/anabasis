#!/usr/bin/env node
/**
 * Λογότυπο και εικονίδια, όλα από το `branding/logo-v2/mark.svg` και το
 * `src/lib/brandIcon.ts`. Τρέξε το μετά από αλλαγή στο σήμα ή στα χρώματα:
 *
 *   node scripts/gen-brand-assets.mjs
 *
 * Θέλει `rsvg-convert` (librsvg). Γράφει στο public/ και στο src-tauri/icons/.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANDROID, APP, iconSvg, IPHONE, MARK_TRANSFORM, readMark, TAB } from '../src/lib/brandIcon.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = resolve(ROOT, 'public');

const mark = readMark(readFileSync(resolve(ROOT, 'branding/logo-v2/mark.svg'), 'utf8'));

/** Το βιολετί με το οποίο ξεκινά η εφαρμογή. Τα άλλα χρώματα τα ζωγραφίζει μόνη της. */
const draw = (shape, theme = 'light') => iconSvg(mark, { accent: [255, 86, 59], theme, ...shape });

const app = draw(APP);
const tab = draw(TAB);

writeFileSync(
  resolve(PUB, 'logo.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><g transform="${MARK_TRANSFORM}">` +
    `<path fill="#191530" d="${mark.letter}"/><path fill="#693DF0" d="${mark.route}"/></g></svg>\n`,
);
// Πριν τρέξει η εφαρμογή, η καρτέλα ακολουθεί το θέμα της συσκευής.
writeFileSync(resolve(PUB, 'favicon.svg'), `${draw(TAB, 'device')}\n`);
// Το landing αλλάζει θέμα με κουμπί, και η καρτέλα του μαζί.
writeFileSync(resolve(PUB, 'favicon-day.svg'), `${tab}\n`);
writeFileSync(resolve(PUB, 'favicon-night.svg'), `${draw(TAB, 'dark')}\n`);
for (const [name, picture, size] of [
  ['pwa-192x192', app, 192],
  ['pwa-512x512', app, 512],
  ['pwa-maskable-512', draw(ANDROID), 512],
  ['apple-touch-icon', draw(IPHONE), 180],
  ['favicon-16', tab, 16],
  ['favicon-32', tab, 32],
  ['favicon-48', tab, 48],
]) {
  const file = resolve(PUB, `${name}.png`);
  execFileSync('rsvg-convert', ['-w', size, '-h', size, '-o', file].map(String), { input: picture });
  console.log(file);
}

// Τα εικονίδια του υπολογιστή τα κόβει το Tauri από ένα μεγάλο.
const big = join(mkdtempSync(join(tmpdir(), 'anabasis-icon-')), 'icon.png');
execFileSync('rsvg-convert', ['-w', '1024', '-h', '1024', '-o', big], { input: app });
execFileSync('npx', ['tauri', 'icon', big], { cwd: ROOT, stdio: 'ignore' });
console.log(resolve(ROOT, 'src-tauri/icons'));
