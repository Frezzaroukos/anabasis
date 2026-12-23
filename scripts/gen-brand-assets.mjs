#!/usr/bin/env node
/**
 * Λογότυπο και εικονίδια, όλα από το `branding/logo-v2/mark.svg`. Τρέξε το μετά από
 * αλλαγή στο σήμα ή στα χρώματα:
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

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = resolve(ROOT, 'public');

const source = readFileSync(resolve(ROOT, 'branding/logo-v2/mark.svg'), 'utf8');
const [LETTER, ROUTE] = [...source.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
if (!LETTER || !ROUTE) throw new Error('branding/logo-v2/mark.svg: περίμενα δύο paths');

/** Το βουνό και η διαδρομή του, σε καμβά 64×64. */
const mark = (letter, route) => `<g transform="translate(0,64) scale(0.00962406,-0.00962406)">
    <path fill="${letter}" d="${LETTER}"/>
    <path fill="${route}" d="${ROUTE}"/>
  </g>`;

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">${body}</svg>\n`;

/** Ο ουρανός της εφαρμογής την ώρα που δύει ο ήλιος, και το σήμα μπροστά του. */
const icon = (scale, radius) => svg(`
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop stop-color="#33298A"/><stop offset=".5" stop-color="#6F4FD0"/>
    <stop offset=".82" stop-color="#C77BB0"/><stop offset="1" stop-color="#F6A97F"/>
  </linearGradient>
  <rect width="64" height="64" rx="${radius}" fill="url(#sky)"/>
  <g transform="translate(32,32) scale(${scale}) translate(-32,-32)">${mark('#FFFFFF', '#FFD3AE')}</g>`);

// Στα 16 px του tab το σήμα θέλει όλο τον χώρο.
const favicon = icon(0.94, 14.5);
const app = icon(0.76, 14.5);
// Το iPhone κόβει μόνο του τις γωνίες, και γεμίζει με μαύρο ό,τι βρει διάφανο.
const iphone = icon(0.76, 0);
// Το Android κόβει σε κύκλο ή ό,τι άλλο: το σήμα μένει στο ασφαλές 80%.
const maskable = icon(0.6, 0);

writeFileSync(resolve(PUB, 'logo.svg'), svg(mark('#191530', '#693DF0')));
writeFileSync(resolve(PUB, 'favicon.svg'), favicon);
for (const [name, picture, size] of [
  ['pwa-192x192', app, 192],
  ['pwa-512x512', app, 512],
  ['pwa-maskable-512', maskable, 512],
  ['apple-touch-icon', iphone, 180],
  ['favicon-16', favicon, 16],
  ['favicon-32', favicon, 32],
  ['favicon-48', favicon, 48],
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
