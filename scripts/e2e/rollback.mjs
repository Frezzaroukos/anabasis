#!/usr/bin/env node
/**
 * Μια έκδοση που σκάει πριν ανοίξει, και το rollback που τη διορθώνει: η ανοιχτή καρτέλα
 * πρέπει να ξαναβρεί την εφαρμογή μόνη της (public/rescue.js). Και το αντίθετο: μια
 * καλή έκδοση δεν διακόπτει ποτέ ανοιχτή προπόνηση.
 *
 * Usage: E2E_BROWSER=chromium|firefox node scripts/e2e/rollback.mjs
 */
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { build } from 'vite';
import { BROWSER, device, launchBrowser, ROOT, serveApp, USER_ID } from '../lib/app.mjs';
import { addExercise, expectText, logSets, startWorkout } from '../lib/steps.mjs';

const work = mkdtempSync(join(tmpdir(), 'anabasis-rollback-'));
const live = join(work, 'dist');

/** Ένα `rename` πάνω σε σύνδεσμο, όπως το promote.sh και το rollback.sh. */
function deploy(name) {
  const next = join(work, '.next');
  symlinkSync(name, next);
  renameSync(next, live);
}

/** Αντίγραφο με άλλο index.html, άρα άλλη έκδοση για τον service worker. */
function release(name, from, change) {
  const folder = join(work, name);
  cpSync(from, folder, { recursive: true });
  const rewrite = (file, edit) => {
    const text = readFileSync(join(folder, file), 'utf8');
    const edited = edit(text);
    if (edited === text) throw new Error(`${name}: ${file} did not change`);
    writeFileSync(join(folder, file), edited);
  };
  change?.(folder, rewrite);
  rewrite('index.html', (html) => html.replace('</title>', `</title><meta name="release" content="${name}" />`));
  const revision = /(index\.html"?,\s*"?revision"?:\s*")[^"]+/;
  rewrite('sw.js', (sw) => sw.replace(revision, `$1${name}`));
}

/** Το αρχείο της εφαρμογής με άλλο όνομα και ένα σφάλμα στην πρώτη γραμμή του. */
function crashAtStart(folder, rewrite) {
  const [, app] = readFileSync(join(folder, 'index.html'), 'utf8').match(/src="\/(assets\/app-[^"]+\.js)"/);
  const crashed = app.replace('app-', 'app-crash-');
  writeFileSync(join(folder, crashed), "throw new Error('bad release');\n");
  rewrite('index.html', (html) => html.replaceAll(app, crashed));
  rewrite('sw.js', (sw) => sw.replaceAll(app, crashed));
}

async function openApp(browser) {
  const context = await browser.newContext({ ...device(390, 844), serviceWorkers: 'allow' });
  context.setDefaultTimeout(10_000);
  await context.addInitScript((id) => {
    const access = { allowed: true, level: 'lifetime', until: null };
    const account = { id, email: 'demo@example.com', role: 'user', access };
    localStorage.setItem('anabasis.auth', JSON.stringify({ token: 'demo', account }));
    localStorage.setItem('anabasis.activeProfile', id);
    localStorage.setItem('anabasis.onboarded', '1');
    localStorage.setItem('anabasis.safety.ack', '1');
    localStorage.setItem('sa.lang', 'en');
  }, USER_ID);
  return context.newPage();
}

const isOpen = (page) => page.locator('#main').waitFor({ state: 'visible', timeout: 12_000 });
const releaseOf = (page) => page.locator('meta[name="release"]').getAttribute('content');
const hasWaiting = async (page) =>
  page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));

async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((done) => setTimeout(done, 200));
  }
}

async function install(page, url) {
  await page.goto(url);
  await isOpen(page);
  await until('the first worker', () => page.evaluate(() => navigator.serviceWorker.controller !== null));
}

async function recoversAfterRollback(browser, url) {
  deploy('good');
  const page = await openApp(browser);
  await install(page, `${url}/calendar`);

  deploy('bad');
  await until('the bad release', async () => {
    await page.reload();
    await page.waitForTimeout(1500);
    return (await releaseOf(page)) === 'bad';
  }, 40_000);
  await page.waitForTimeout(6000);
  if ((await page.locator('#app-skeleton').count()) !== 1) throw new Error('the bad release opened');

  let loads = 0;
  page.on('load', () => (loads += 1));
  deploy('good');
  await page.reload();
  await isOpen(page);
  if ((await releaseOf(page)) !== 'good') throw new Error('still the bad release');
  await page.waitForTimeout(8000);
  if (loads > 2) throw new Error(`${loads} loads: it keeps reloading`);
  await page.context().close();
  return `back after ${loads} loads, tab left open`;
}

async function waitsForTheWorkout(browser, url) {
  deploy('good');
  const page = await openApp(browser);
  await install(page, url);
  await startWorkout(page, url, 'Rollback day');
  await addExercise(page, 'Bench Press');
  await logSets(page, 'Bench Press', [[60, 5]]);
  await page.evaluate(() => (window.sameLoad = true));

  deploy('next');
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((found) => found.update()));
  await until('the next release', () => hasWaiting(page));
  // Κλείδωμα της οθόνης ανάμεσα σε δύο σετ, και επιστροφή.
  for (const visibility of ['hidden', 'visible']) {
    await page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, visibility);
    await page.waitForTimeout(6500);
  }
  if (!(await page.evaluate(() => window.sameLoad))) throw new Error('the page reloaded');
  if (!(await hasWaiting(page))) throw new Error('the next release did not wait');
  await expectText(page, '60kg × 5');
  await page.context().close();
  return 'the next release waited, the set stayed on screen';
}

const source = process.env.E2E_DIST ? resolve(ROOT, process.env.E2E_DIST) : join(work, 'build');
if (!process.env.E2E_DIST) {
  await build({ root: ROOT, logLevel: 'warn', build: { outDir: source, emptyOutDir: true } });
}
release('good', source);
release('next', source);
release('bad', source, crashAtStart);
deploy('good');
process.env.E2E_DIST = live;

const app = await serveApp(live);
const browser = await launchBrowser();
let failed = false;
for (const check of [recoversAfterRollback, waitsForTheWorkout]) {
  try {
    console.log(`✓ ${BROWSER} ${check.name}: ${await check(browser, app.url)}`);
  } catch (error) {
    failed = true;
    console.error(`✗ ${BROWSER} ${check.name}: ${error.message}`);
  }
}
await browser.close();
app.close();
rmSync(work, { recursive: true });
process.exit(failed ? 1 : 0);
