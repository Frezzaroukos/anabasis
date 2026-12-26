#!/usr/bin/env node
/**
 * End-to-end smoke for the main flows, in the real production bundle.
 *
 * Every viewport gets a fresh browser context with a signed-in account and an
 * empty database. At 320px the server never answers, as in a gym with no signal.
 * See scripts/lib/app.mjs for the shared setup.
 *
 * Usage: node scripts/e2e/smoke.mjs
 * Exit code 0 only when every flow passes at both widths with no console errors,
 * page errors or horizontal overflow.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import {
  BROWSER,
  checkOverflow,
  collectErrors,
  device,
  launchBrowser,
  reload,
  serveApp,
  signIn,
  visit,
} from '../lib/app.mjs';
import { ownExercises } from '../../src/features/demo/rows.ts';
import {
  addExercise,
  chooseAction,
  expectGone,
  expectText,
  finishWorkout,
  logBodyWeight,
  logSets,
  setRows,
  startWorkout,
} from '../lib/steps.mjs';

const SHOTS = `/tmp/anabasis-e2e-shots/${BROWSER}`;
const VIEWPORTS = [
  { width: 390, height: 844, offline: false },
  { width: 320, height: 640, offline: true },
];

const results = [];

function pass(viewport, flow, detail) {
  results.push({ flow, viewport, ok: true });
  console.log(`PASS [${viewport}] ${flow} — ${detail}`);
}

function fail(viewport, flow, error) {
  const detail = error instanceof Error ? error.message : String(error);
  results.push({ flow, viewport, ok: false });
  console.log(`FAIL [${viewport}] ${flow} — ${detail}`);
}

async function addWorkout(page) {
  await startWorkout(page, baseUrl, 'E2E Smoke');
  await addExercise(page, 'Back Squat');
  await logSets(page, 'Back Squat', [[60, 5]]);
  await page.getByLabel('Reps').fill('5');
  await page.getByRole('button', { name: 'Add set', exact: true }).click();
  await page.locator('text=60kg × 5').nth(1).waitFor({ state: 'visible', timeout: 8000 });
  await checkOverflow(page, 'active workout');
}

async function flow1(page) {
  await addWorkout(page);
  await finishWorkout(page);
  await visit(page, `${baseUrl}/history`);
  await expectText(page, 'E2E Smoke');
  await checkOverflow(page, 'history');
  return `saved ${page.url()}`;
}

async function openDetail(page) {
  await visit(page, `${baseUrl}/history`);
  await page.getByText('E2E Smoke', { exact: false }).first().click();
  await page.waitForURL(/\/history\/[^/]+$/);
  await expectText(page, 'Back Squat');
}

async function flow2(page) {
  await openDetail(page);
  await setRows(page).first().click();
  await page.getByLabel('Weight (kg)').fill('65');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('65kg × 5', { exact: false }).first().waitFor({ state: 'visible' });

  await reload(page);
  await expectText(page, '65kg × 5');
  await checkOverflow(page, 'workout detail');
  return 'weight edit persisted after reload';
}

async function flow3(page) {
  await openDetail(page);
  await chooseAction(page, 'Set 2: 60kg × 5', 'Delete');
  await expectGone(page, '60kg × 5');
  if ((await setRows(page).count()) !== 1) throw new Error('set delete did not leave one row');

  // Whole-workout delete is the path with a confirm + Undo toast.
  await page.getByRole('button', { name: 'Edit workout', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Delete this workout', exact: true }).click();
  await sheet.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForURL('**/history');

  const status = page.getByRole('status');
  await status.getByText('Workout deleted', { exact: false }).waitFor({ state: 'visible' });
  await status.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForURL(/\/history\/[^/]+$/);
  await expectText(page, 'E2E Smoke');
  return 'set deleted; workout delete + undo restored';
}

async function flow4(page) {
  await visit(page, `${baseUrl}/body`);
  await logBodyWeight(page);
  await checkOverflow(page, 'body');
  return 'add → edit → confirmed delete';
}

async function flow5(page) {
  await visit(page, `${baseUrl}/settings/data`);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Workouts (CSV)', exact: true }).click(),
  ]);
  const file = await download.path();
  const text = readFileSync(file, 'utf8');
  if (!text.replace(/^\uFEFF/, '').startsWith('date,workout,activity')) {
    throw new Error(`unexpected CSV header: ${text.slice(0, 60)}`);
  }

  await page.getByRole('button', { name: 'Check now', exact: true }).click();
  await page
    .getByRole('status')
    .filter({ hasText: /No problems found|issues found/ })
    .first()
    .waitFor({ state: 'visible' });
  await checkOverflow(page, 'settings data');
  return `CSV ${download.suggestedFilename()} header ok; integrity ran`;
}

async function flow6(page) {
  await visit(page, `${baseUrl}/activities`);
  await page.getByRole('button', { name: 'New activity', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name', { exact: true }).fill('E2E Archery');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expectText(page, 'E2E Archery');

  const row = page.getByText('E2E Archery', { exact: false }).first().locator('xpath=ancestor::li');
  await row.waitFor({ state: 'visible' });
  await chooseAction(page, 'E2E Archery', 'Delete');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expectGone(page, 'E2E Archery');
  await checkOverflow(page, 'activities');
  return 'custom activity created and deleted';
}

async function flow7(page) {
  await openDetail(page);
  await chooseAction(page, 'Set 1: 65kg × 5', 'Delete');
  const status = page.getByRole('status');
  await status.getByText('Set deleted', { exact: false }).waitFor({ state: 'visible' });
  await status.getByRole('button', { name: 'Undo', exact: true }).click();
  await setRows(page).first().waitFor({ state: 'visible' });

  await chooseAction(page, 'Back Squat', 'Remove exercise');
  const confirm = page.getByRole('dialog');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  const toast = page.getByRole('status');
  await toast.getByText('Exercise removed', { exact: false }).waitFor({ state: 'visible' });
  await toast.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectText(page, 'Back Squat');
  return 'set delete + undo; exercise delete + undo';
}

async function flow8(page) {
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return {
      iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      day: d.getDate(),
      month: d.getMonth(),
    };
  });
  await visit(page, `${baseUrl}/calendar`);
  await page.getByRole('button', { name: 'Schedule session', exact: true }).click();
  let sheet = page.getByRole('dialog');
  await sheet.getByLabel('Title').fill('Plan Tomorrow');
  await sheet.getByLabel('Date').fill(tomorrow.iso);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });

  const now = new Date();
  if (tomorrow.month !== now.getMonth()) {
    await page.getByRole('button', { name: 'Next month', exact: true }).click();
  }
  // Το κελί της μέρας λέει ότι κάτι την περιμένει.
  await page.getByRole('button', { name: new RegExp(` ${tomorrow.day}, \\d{4}, Planned$`) }).click();
  await page.getByText('Plan Tomorrow', { exact: false }).first().click();
  sheet = page.getByRole('dialog');
  await sheet.getByLabel('Title').fill('Plan Tomorrow Edited');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await expectText(page, 'Plan Tomorrow Edited');

  await page.getByText('Plan Tomorrow Edited', { exact: false }).first().click();
  sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Delete this planned session?', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Delete this planned session?' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await sheet.first().waitFor({ state: 'detached' });
  await expectGone(page, 'Plan Tomorrow Edited');
  await checkOverflow(page, 'calendar planner');

  // Σήμερα: η κάρτα της αρχικής το ξεκινά, και μετά η μέρα το δείχνει ολοκληρωμένο.
  await visit(page, `${baseUrl}/calendar`);
  await page.getByRole('button', { name: 'Schedule session', exact: true }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByLabel('Title').fill('Plan Today');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });

  await visit(page, `${baseUrl}/`);
  await expectText(page, 'Plan Today');
  await expectText(page, 'Planned for today');
  await checkOverflow(page, 'dashboard');

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForURL('**/workout/active');
  await addExercise(page, 'Back Squat');
  await logSets(page, 'Back Squat', [[50, 5]]);
  await finishWorkout(page);
  await visit(page, `${baseUrl}/calendar`);
  // Το σχέδιο έγινε προπόνηση: φαίνεται μία φορά, και η μέρα δεν περιμένει τίποτα.
  await page.getByRole('link', { name: /^Plan Today/ }).waitFor();
  if ((await page.getByText('Plan Today').count()) !== 1) throw new Error('the plan is listed twice');
  if (await page.getByRole('button', { name: /, Planned$/ }).count()) {
    throw new Error('the day still waits for a session that is done');
  }
  return 'tomorrow planned created/edited/deleted; today planned started and done';
}

async function flow9(page) {
  await visit(page, `${baseUrl}/goals`);
  await checkOverflow(page, 'goals');
  await page.getByRole('button', { name: 'New goal', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await expectText(page, '4 sessions');

  await chooseAction(page, '4 sessions / week', 'Archive');
  await page.getByRole('button', { name: /Show archived \(1\)/ }).click();
  await chooseAction(page, '4 sessions / week', 'Unarchive');
  await page.getByRole('button', { name: /Show archived/ }).waitFor({ state: 'detached' });
  await expectText(page, '4 sessions');
  return 'created → archived → shown → unarchived';
}

async function flow10(page) {
  await visit(page, `${baseUrl}/programs`);
  await page.getByRole('button', { name: 'New program', exact: true }).click();
  await page.getByLabel('Name').fill('E2E Program');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL(/\/programs\/[^/]+$/);
  await expectText(page, 'E2E Program');

  await page.getByRole('button', { name: /Add description/ }).click();
  await page.getByLabel('Description').fill('Built by the D4 e2e smoke.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectText(page, 'Built by the D4 e2e smoke.');

  await visit(page, `${baseUrl}/programs`);
  await checkOverflow(page, 'programs');
  await chooseAction(page, 'E2E Program', 'Duplicate');
  await page.waitForURL(/\/programs\/[^/]+$/);
  await expectText(page, 'E2E Program (2)');
  return 'created, description edited, duplicated';
}

async function flow11(page) {
  await visit(page, `${baseUrl}/exercises`);
  await checkOverflow(page, 'exercises');
  await page.getByRole('button', { name: 'New exercise', exact: true }).click();
  let sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name').fill('E2E Temp Exercise');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await expectText(page, 'E2E Temp Exercise');

  await chooseAction(page, 'E2E Temp Exercise', 'Edit exercise');
  sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Delete exercise', exact: true }).click();
  let confirm = page.getByRole('dialog', { name: 'Delete “E2E Temp Exercise”?' });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirm.waitFor({ state: 'detached' });
  await expectGone(page, 'E2E Temp Exercise');

  // Ο λογαριασμός έχει δική του «Lunges» από πριν μπει η έτοιμη: φαίνεται μία φορά.
  const twins = page.getByRole('button', { name: 'Actions for Lunges', exact: true });
  if ((await twins.count()) !== 1) throw new Error('own exercise shown next to its built-in twin');

  // Με ιστορικό: το delete πρέπει να μπλοκάρεται με εξήγηση.
  await page.getByRole('button', { name: 'New exercise', exact: true }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name').fill('E2E History Lift');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });

  await startWorkout(page, baseUrl, 'E2E History Workout');
  await addExercise(page, 'E2E History Lift');
  await logSets(page, 'E2E History Lift', [[40, 5]]);
  await finishWorkout(page);

  await visit(page, `${baseUrl}/exercises`);
  await chooseAction(page, 'E2E History Lift', 'Edit exercise');
  sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Delete exercise', exact: true }).click();
  confirm = page.getByRole('dialog', { name: 'Delete “E2E History Lift”?' });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirm.waitFor({ state: 'detached' });
  await expectText(page, 'used in your history');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await expectText(page, 'E2E History Lift');
  return 'no-history delete confirmed; history delete blocked';
}

async function flow12(page) {
  await visit(page, `${baseUrl}/`);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  await page.evaluate(() => {
    const el = document.activeElement;
    if (!el) throw new Error('no focus after Tab');
    if (!el.textContent?.includes('Skip to main content')) {
      throw new Error(`first Tab focused ${el.tagName}: ${el.textContent?.slice(0, 60)}`);
    }
  });
  await page.keyboard.press('Enter');
  const id = await page.evaluate(() => document.activeElement?.id ?? '');
  if (id !== 'main') throw new Error(`Enter on skip link focused #${id || '(none)'} instead of #main`);
  return 'skip link is first tab stop and moves focus to main';
}

const FLOWS = [
  ['1. log a workout → history', flow1],
  ['2. edit a set weight → reload', flow2],
  ['3. delete set / workout + undo', flow3],
  ['4. body add → edit → delete', flow4],
  ['5. CSV export + integrity check', flow5],
  ['6. custom activity create → delete', flow6],
  ['7. set/exercise delete + undo', flow7],
  ['8. planner create/edit/delete + done', flow8],
  ['9. goals archive/unarchive', flow9],
  ['10. programs create/edit/duplicate', flow10],
  ['11. exercise delete + blocked', flow11],
  ['12. keyboard skip link', flow12],
  ['13. picture of a workout', flow13],
  ['14. the example, next to real data', flow14],
];

/** Η εικόνα βγαίνει ολόκληρη και στο μέγεθος του story. */
async function flow13(page) {
  await openDetail(page);
  await page.getByRole('button', { name: 'Make a picture', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.locator('img').waitFor({ state: 'visible' });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  const png = readFileSync(await download.path());
  const size = `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`;
  if (size !== '1080×1920' || png.length < 40_000) throw new Error(`picture: ${size}, ${png.length} bytes`);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  return `${size}, ${Math.round(png.length / 1024)} KB`;
}

/** Το παράδειγμα ανοίγει και σε συνδεδεμένη συσκευή, και δεν αγγίζει τίποτα δικό της. */
async function flow14(page) {
  // Από σελίδα χωρίς κώδικα: στο /demo η μνήμη είναι άλλη, και η εφαρμογή γράφει στη δική της.
  const memory = async () => {
    await visit(page, `${baseUrl}/robots.txt`);
    return page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
  };
  const before = await memory();
  const calls = [];
  const note = (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) calls.push(request.url());
  };
  page.on('request', note);
  await visit(page, `${baseUrl}/demo`);
  await expectText(page, '1008 m');
  await visit(page, `${baseUrl}/demo/friends`);
  await expectText(page, '1184 m');
  await visit(page, `${baseUrl}/demo/settings/account`);
  await expectText(page, 'This needs an account of your own');
  await checkOverflow(page, 'demo');
  page.off('request', note);
  if (calls.length > 0) throw new Error(`the example called the server: ${calls[0]}`);
  if ((await memory()) !== before) throw new Error('the example changed this device');
  await visit(page, `${baseUrl}/history`);
  await expectText(page, 'E2E Smoke');
  return 'own database, no server calls, device unchanged';
}

async function runViewport(browser, { width, height, offline }) {
  const context = await browser.newContext(device(width, height));
  await signIn(context, { offline, rows: { exercises: ownExercises() } });
  const page = await context.newPage();
  // Χωρίς δίκτυο ο browser γράφει μόνος του ένα λάθος για κάθε κλήση.
  const errors = collectErrors(
    page,
    (text) => offline && text.startsWith('Failed to load resource'),
  );

  for (const [name, flow] of FLOWS) {
    const before = errors.length;
    try {
      const detail = await flow(page);
      if (errors.length > before) throw new Error(errors[before]);
      pass(`${width}px`, name, detail);
    } catch (error) {
      const path = join(SHOTS, `${width}-${name.split('.')[0]}.png`);
      await page.screenshot({ path, fullPage: true }).catch(() => {});
      fail(`${width}px`, name, error);
    }
  }
  await context.close();
}

let baseUrl = '';
let app;
let browser;
try {
  mkdirSync(SHOTS, { recursive: true });
  app = await serveApp('/tmp/anabasis-e2e');
  baseUrl = app.url;
  browser = await launchBrowser();
  await Promise.all(VIEWPORTS.map((viewport) => runViewport(browser, viewport)));
} catch (error) {
  console.error(error);
} finally {
  await browser?.close();
  await app?.close();
}

const failures = results.filter((result) => !result.ok);
const complete = results.length === VIEWPORTS.length * FLOWS.length;
if (failures.length === 0 && complete) {
  console.log(`\nE2E smoke: PASS (${results.length} flow/viewport pairs)`);
} else {
  console.log(`\nE2E smoke: FAIL (${failures.length} failing flow/viewport pairs)`);
  console.log(`screenshots: ${SHOTS}`);
  process.exitCode = 1;
}
