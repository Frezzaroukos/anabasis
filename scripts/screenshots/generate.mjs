#!/usr/bin/env node
/**
 * Every published picture of the app: landing, link preview, install prompt, README.
 *
 * Same signed-in demo account and data as the browser tests, so the pictures
 * always show the app as it is. Nothing reaches a server. Needs ImageMagick.
 *
 * Usage: node scripts/screenshots/generate.mjs [part of a file name]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { launchBrowser, ROOT, serveApp, signIn, visit } from '../lib/app.mjs';
import { demoNow, demoRows } from '../../src/features/demo/rows.ts';

const FRONT_LEVER = '/skills/sk-00000000-0000-4000-8000-000000000002';
const WEIGHTED_PULL_UPS = '/exercises/ex-00000000-0000-4000-8000-000000000010';

const PHONE = { width: 390, height: 844, scale: 2 };
const DESKTOP = { width: 1280, height: 800, scale: 1.5 };

/** Με τη σειρά που τις βλέπει κανείς στο README. */
const HERO = [
  'public/screenshots/mobile-dashboard.png',
  'src/landing/shots/log-en-day.webp',
  'src/landing/shots/skill-en-day.webp',
  'src/landing/shots/record-en-day.webp',
];

/** Το landing έχει δύο γλώσσες και δύο θέματα, και οι εικόνες του πάνε μαζί. */
const landing = ['en', 'el'].flatMap((language) =>
  ['day', 'night'].flatMap((time) => {
    const shot = (name, rest) => ({
      file: `src/landing/shots/${name}-${language}-${time}.webp`,
      language,
      time,
      ...rest,
    });
    return [
      shot('home', { path: '/' }),
      shot('log', { path: '/workout/active', inProgress: true }),
      shot('skill', { path: FRONT_LEVER }),
      shot('record', { path: WEIGHTED_PULL_UPS }),
    ];
  }),
);

const only = process.argv[2] ?? '';
const wanted = (file) => file.includes(only);

const SHOTS = [
  ...landing,
  { file: 'public/screenshots/mobile-dashboard.png', path: '/' },
  { file: 'public/screenshots/mobile-calendar.png', path: '/calendar' },
  { file: 'public/screenshots/mobile-skills.png', path: FRONT_LEVER },
  { file: 'public/screenshots/desktop-dashboard.png', path: '/', screen: DESKTOP },
  { file: 'public/screenshots/desktop-calendar.png', path: '/calendar', screen: DESKTOP },
].filter(({ file }) => wanted(file));

const PREVIEWS = [
  { file: 'og.png', language: 'en' },
  { file: 'og-el.png', language: 'el' },
  // Για προσκλήσεις και κωδικούς, που έχουν μία διεύθυνση σε όλες τις γλώσσες: χωρίς λόγια.
  {
    file: 'og-app.png',
    language: 'en',
    css: `
      .hero h1 { visibility: hidden }
      .top { transform: scale(2.4); transform-origin: 0 0 }
      .hero .mountain { height: 520px }`,
  },
];

const temp = mkdtempSync(join(tmpdir(), 'anabasis-shots-'));
const now = demoNow();

function magick(...args) {
  const { status, stderr } = spawnSync('magick', args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr || 'ImageMagick failed');
}

/** PNG παντού εκτός από το landing, όπου μετράει κάθε kilobyte. */
function save(png, file, size) {
  const target = join(ROOT, file);
  mkdirSync(dirname(target), { recursive: true });
  magick(png, '-strip', ...(size ? ['-resize', size] : []), ...(file.endsWith('.webp') ? ['-quality', '82'] : []), target);
  console.log(file);
}

async function openContext(browser, { screen = PHONE, language = 'en', time = 'day', inProgress = false }) {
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
  await signIn(context, {
    language,
    rows: demoRows(now, { language, inProgress }),
    account: { username: 'niki', display_name: language === 'el' ? 'Νίκη' : 'Niki' },
  });
  await context.addInitScript(
    (theme) => localStorage.setItem('anabasis.theme', theme),
    time === 'night' ? 'dark' : 'light',
  );
  return context;
}

/** Η αρχική φέρνει πρώτη φορά τα δεδομένα από το «cloud»· μετά ανοίγει η σελίδα. */
async function capture(browser, baseUrl, shot) {
  const context = await openContext(browser, shot);
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw error;
  });
  await visit(page, baseUrl);
  if (shot.path !== '/') await visit(page, baseUrl + shot.path);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const png = join(temp, `${shot.file.replaceAll('/', '_')}.png`);
  await page.screenshot({ path: png });
  await context.close();
  save(png, shot.file);
}

/** Ό,τι στέλνει η ίδια η εφαρμογή σε story, από τη σελίδα μιας προπόνησης ή το προφίλ. */
const PICTURES = [
  { light: 'dawn', path: '/history/demo-2-strength' },
  { light: 'dusk', path: '/history/demo-8-strength', record: true },
  { light: 'night', path: '/me' },
];
const LIGHTS = ['dawn', 'day', 'dusk', 'night'];

async function appPicture(browser, baseUrl, language, { light, path, record }) {
  const page = await (await openContext(browser, { language })).newPage();
  await visit(page, `${baseUrl}/demo${path}`);
  await page.getByRole('button', { name: language === 'el' ? 'Φτιάξε εικόνα' : 'Make a picture' }).click();
  const dialog = page.getByRole('dialog');
  const choice = (group, index) => dialog.getByRole('radiogroup').nth(group).getByRole('radio').nth(index);
  if (record) await choice(0, 1).check({ force: true });
  await choice(-1, LIGHTS.indexOf(light)).check({ force: true });
  await page.waitForTimeout(700);
  // Μέσα από καμβά: η πολιτική ασφαλείας της σελίδας δεν αφήνει fetch σε blob.
  const url = await dialog.locator('img').evaluate((img) => {
    const canvas = Object.assign(document.createElement('canvas'), {
      width: img.naturalWidth,
      height: img.naturalHeight,
    });
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas.toDataURL();
  });
  const png = join(temp, `picture-${light}-${language}.png`);
  writeFileSync(png, Buffer.from(url.split(',')[1], 'base64'));
  await page.context().close();
  save(png, `src/landing/shots/picture-${light}-${language}.webp`, '540x');
}

/** Η εικόνα που δείχνουν τα chat και τα social: ο τίτλος και το βουνό του landing, ολόκληρο. */
async function linkPreview(browser, baseUrl, { language, file, css = '' }) {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 630 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await visit(page, `${baseUrl}/${language}/`);
  // Ό,τι πατιέται δεν έχει θέση σε εικόνα, και το κείμενο το γράφει το chat από κάτω.
  await page.addStyleTag({
    content: `
      .top nav, .hero .button, .hero .note, .hero .lead, .rising { display: none !important }
      .top { background: none !important; backdrop-filter: none !important }
      .hero { height: 630px; padding-top: 104px !important }
      .hero .actions { display: none !important }
      .hero .mountain { position: absolute; inset: auto 0 0; height: 440px }${css}`,
  });
  await page.evaluate(() => document.fonts.ready);
  const png = join(temp, file);
  await page.screenshot({ path: png });
  await context.close();
  save(png, `public/${file}`);
}

function readmeHero() {
  const rounded = (file) => [
    '(', join(ROOT, file), '-resize', '270x', '-alpha', 'set',
    '(', '+clone', '-alpha', 'transparent', '-fill', 'white',
    '-draw', 'roundrectangle 0,0,%[fx:w-1],%[fx:h-1],30,30', ')',
    '-compose', 'DstIn', '-composite', ')',
  ];
  magick(
    '-size', '1240x672', 'gradient:#a9b9ea-#fbdcc3',
    '(', '-background', 'none', ...HERO.flatMap(rounded), '+smush', '24', ')',
    '-gravity', 'center', '-compose', 'over', '-composite', '-strip',
    join(ROOT, 'docs/screenshots/hero.png'),
  );
  console.log('docs/screenshots/hero.png');
}

let app;
let browsers = {};
try {
  app = await serveApp(join(temp, 'dist'));
  browsers = { en: await launchBrowser('en'), el: await launchBrowser('el') };
  for (let i = 0; i < SHOTS.length; i += 6) {
    await Promise.all(
      SHOTS.slice(i, i + 6).map((shot) => capture(browsers[shot.language ?? 'en'], app.url, shot)),
    );
  }
  await Promise.all(
    ['en', 'el'].flatMap((language) =>
      PICTURES.filter(({ light }) => wanted(`picture-${light}-${language}`)).map((picture) =>
        appPicture(browsers[language], app.url, language, picture),
      ),
    ),
  );
  for (const preview of PREVIEWS) {
    if (wanted(preview.file)) await linkPreview(browsers[preview.language], app.url, preview);
  }
  if (!only) readmeHero();
} finally {
  await Promise.all(Object.values(browsers).map((browser) => browser.close()));
  await app?.close();
  rmSync(temp, { recursive: true, force: true });
}
