#!/usr/bin/env node
/**
 * Every published picture of the app: landing, link preview, install prompt, README.
 *
 * Same signed-in demo account and data as the browser tests, so the pictures
 * always show the app as it is. Nothing reaches a server. Needs ImageMagick.
 *
 * Usage: node scripts/screenshots/generate.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { launchBrowser, ROOT, serveApp, signIn } from '../lib/app.mjs';
import { demoNow, demoRows } from '../lib/demoData.mjs';

const FRONT_LEVER = '/skills/sk-00000000-0000-4000-8000-000000000002';
const WEIGHTED_PULL_UPS = '/exercises/ex-00000000-0000-4000-8000-000000000010';

const PHONE = { width: 390, height: 844, scale: 2 };
const DESKTOP = { width: 1280, height: 800, scale: 1.5 };

const HERO = ['log', 'skill', 'record', 'calendar'];

const landing = (language) => [
  { file: `src/landing/shots/log-${language}.webp`, path: '/workout/active', language, inProgress: true },
  { file: `src/landing/shots/skill-${language}.webp`, path: FRONT_LEVER, language },
  { file: `src/landing/shots/record-${language}.webp`, path: WEIGHTED_PULL_UPS, language },
];

const SHOTS = [
  ...landing('en'),
  ...landing('el'),
  { file: 'public/screenshots/mobile-dashboard.png', path: '/' },
  { file: 'public/screenshots/mobile-calendar.png', path: '/calendar' },
  { file: 'public/screenshots/mobile-skills.png', path: FRONT_LEVER },
  { file: 'public/screenshots/desktop-dashboard.png', path: '/', screen: DESKTOP },
  { file: 'public/screenshots/desktop-calendar.png', path: '/calendar', screen: DESKTOP },
];

const temp = mkdtempSync(join(tmpdir(), 'anabasis-shots-'));
const now = demoNow();

function magick(...args) {
  const { status, stderr } = spawnSync('magick', args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr || 'ImageMagick failed');
}

/** PNG παντού εκτός από το landing, όπου μετράει κάθε kilobyte. */
function save(png, file) {
  const target = join(ROOT, file);
  mkdirSync(dirname(target), { recursive: true });
  magick(png, '-strip', ...(file.endsWith('.webp') ? ['-quality', '82'] : []), target);
  console.log(file);
}

async function openContext(browser, { screen = PHONE, language = 'en', inProgress = false }) {
  const context = await browser.newContext({
    viewport: { width: screen.width, height: screen.height },
    deviceScaleFactor: screen.scale,
    isMobile: screen === PHONE,
    hasTouch: screen === PHONE,
    locale: language,
    timezoneId: 'Europe/Athens',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  await context.clock.install({ time: now });
  await signIn(context, { language, rows: demoRows(now, { language, inProgress }) });
  return context;
}

/** Η αρχική φέρνει πρώτη φορά τα δεδομένα από το «cloud»· μετά ανοίγει η σελίδα. */
async function capture(browser, baseUrl, shot) {
  const context = await openContext(browser, shot);
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  if (shot.path !== '/') await page.goto(baseUrl + shot.path, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const png = join(temp, `${shot.file.replaceAll('/', '_')}.png`);
  await page.screenshot({ path: png });
  await context.close();
  save(png, shot.file);
}

/** Η εικόνα που δείχνουν τα chat και τα social: το πάνω μέρος του landing χωρίς κουμπιά. */
async function linkPreview(browser, baseUrl) {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 630 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/en/`, { waitUntil: 'networkidle' });
  // Ό,τι πατιέται δεν έχει θέση σε εικόνα.
  await page.addStyleTag({
    content: '.top nav, .hero .button, .hero .note { display: none !important }',
  });
  await page.evaluate(() => document.fonts.ready);
  const png = join(temp, 'og.png');
  await page.screenshot({ path: png });
  await context.close();
  save(png, 'public/og.png');
}

function readmeHero() {
  const inputs = HERO.map((name) =>
    join(ROOT, name === 'calendar' ? 'public/screenshots/mobile-calendar.png' : `src/landing/shots/${name}-en.webp`),
  );
  magick(
    ...inputs.flatMap((input) => ['(', input, '-resize', '270x', '-bordercolor', '#e4e4ea', '-border', '1', ')']),
    '+smush', '24', '-background', '#f4f0fd', '-gravity', 'center', '-extent', '1240x672',
    join(ROOT, 'docs/screenshots/hero.png'),
  );
  console.log('docs/screenshots/hero.png');
}

let app;
let browsers = {};
try {
  app = await serveApp(join(temp, 'dist'));
  browsers = { en: await launchBrowser('en'), el: await launchBrowser('el') };
  await Promise.all(SHOTS.map((shot) => capture(browsers[shot.language ?? 'en'], app.url, shot)));
  await linkPreview(browsers.en, app.url);
  readmeHero();
} finally {
  await Promise.all(Object.values(browsers).map((browser) => browser.close()));
  await app?.close();
  rmSync(temp, { recursive: true, force: true });
}
