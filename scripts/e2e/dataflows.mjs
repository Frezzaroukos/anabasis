#!/usr/bin/env node
/**
 * Data-flow e2e: πραγματικές ροές δεδομένων σε mobile browser (390×844).
 *
 * Τρέχει 3 φορές, κάθε μία με άδεια βάση, για να φανεί αν κάτι περνά μόνο κατά
 * τύχη. Κάθε βήμα αφήνει screenshot στο /tmp/anabasis-e2e-flows/. Το build και ο
 * συνδεδεμένος λογαριασμός: scripts/lib/app.mjs.
 *
 * Ροές: (1) προπόνηση 2 ασκήσεων × 3 σετ → ιστορικό, (2) edit βάρους → reload,
 * (3) delete σετ → undo, (4) delete προπόνησης → εξαφανίζεται, (5) σώμα
 * add/edit/delete, (6) planned σήμερα → Start από αρχική, (7) CSV export,
 * (8) τρέξιμο από τον ελεύθερο τίτλο → απόσταση, ρυθμός, διάρκεια.
 *
 * Usage: node scripts/e2e/dataflows.mjs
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
import {
  addExercise,
  chooseAction,
  expectGone,
  expectText,
  finishWorkout,
  logSets,
  setRows,
  startWorkout,
} from '../lib/steps.mjs';

const SHOTS = `/tmp/anabasis-e2e-flows/${BROWSER}`;
const RUNS = Number(process.env.E2E_RUNS ?? 3);

let baseUrl = '';
let app;
let browser;
const results = [];

async function goto(page, path) {
  await visit(page, `${baseUrl}${path}`);
}

async function openWorkout(page, title) {
  await goto(page, '/history');
  await page.getByText(title, { exact: false }).first().click();
  await page.waitForURL(/\/history\/[^/]+$/);
  await expectText(page, 'Back Squat');
}

// ───────────────────────── flows ─────────────────────────

async function flowWorkout(page, state, run) {
  state.workoutTitle = `Dataflows Run ${run}`;
  await startWorkout(page, baseUrl, state.workoutTitle);
  await addExercise(page, 'Back Squat');
  await logSets(page, 'Back Squat', [[60, 5], [65, 5], [70, 5]]);
  await addExercise(page, 'Bench Press');
  await logSets(page, 'Bench Press', [[40, 5], [45, 5], [50, 5]]);
  await checkOverflow(page, 'active workout');

  await finishWorkout(page, { feel: 'Strong' });
  await expectText(page, '💪 Strong');
  await goto(page, '/history');
  await expectText(page, state.workoutTitle);
  await checkOverflow(page, 'history');
  return '2 exercises × 3 sets saved; workout visible in history';
}

async function flowEditWeight(page, state) {
  await openWorkout(page, state.workoutTitle);
  await expectText(page, 'Bench Press');
  await setRows(page).first().click();
  await page.getByLabel('Weight (kg)').fill('77.5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectText(page, '77.5kg × 5');

  await reload(page);
  await expectText(page, '77.5kg × 5');
  await checkOverflow(page, 'workout detail');
  return 'weight 77.5kg persisted after reload';
}

async function flowDeleteSet(page, state) {
  await openWorkout(page, state.workoutTitle);
  const before = await setRows(page).count();
  if (before < 6) throw new Error(`expected ≥6 sets before delete, found ${before}`);

  await chooseAction(page, 'Set 3: 50kg × 5', 'Delete');
  const status = page.getByRole('status');
  await status.getByText('Set deleted', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
  const afterDelete = await setRows(page).count();
  if (afterDelete !== before - 1) {
    throw new Error(`set count ${before} → ${afterDelete}; expected ${before - 1}`);
  }

  await status.getByRole('button', { name: 'Undo', exact: true }).click();
  await setRows(page).nth(before - 1).waitFor({ state: 'visible', timeout: 8000 });
  const afterUndo = await setRows(page).count();
  if (afterUndo !== before) throw new Error(`undo restored ${afterUndo}/${before} sets`);
  return `delete ${before}→${afterDelete}, undo→${afterUndo} sets`;
}

async function flowDeleteWorkout(page, state) {
  await openWorkout(page, state.workoutTitle);
  await page.getByRole('button', { name: 'Edit workout', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Delete this workout', exact: true }).click();
  const confirm = page.getByRole('dialog');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForURL('**/history');
  await expectGone(page, state.workoutTitle);

  await reload(page);
  const stillThere = await page.getByText(state.workoutTitle, { exact: false }).count();
  if (stillThere > 0) throw new Error('workout title still visible after reload');
  return 'workout deleted; gone after reload';
}

async function flowBody(page) {
  await goto(page, '/body');
  await page.getByRole('textbox', { name: /^Weight/ }).fill('78.5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectText(page, 'Recent entries');

  await page.getByRole('button', { name: 'Edit entry', exact: true }).click();
  await page.getByRole('textbox', { name: /^Weight/ }).fill('79.5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectText(page, '79.5 kg');

  await page.getByRole('button', { name: 'Clear entry', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expectGone(page, '79.5 kg');
  await checkOverflow(page, 'body');
  return 'body add → edit → confirmed delete';
}

async function flowPlanner(page) {
  await goto(page, '/calendar');
  await page.getByRole('button', { name: 'Schedule session', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Title').fill('Flow Plan');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });

  await goto(page, '/');
  // Η Αρχική δείχνει το σημερινό planned στο κύριο CTA (StartWorkoutCta)·
  // η παλιά κάρτα «Today in your plan» κρύβεται όταν υπάρχει ένα planned.
  await expectText(page, 'Start Flow Plan');
  await expectText(page, 'The session you planned for today');
  await page.getByRole('button', { name: /^Start Flow Plan/ }).click();
  await page.waitForURL('**/workout/active');

  await addExercise(page, 'Back Squat');
  await logSets(page, 'Back Squat', [[40, 5]]);
  await finishWorkout(page);
  return 'planned today started from home and finished';
}

async function flowCsv(page) {
  await goto(page, '/settings/data');
  const [workoutsDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Workouts (CSV)', exact: true }).click(),
  ]);
  const workoutsCsv = readFileSync(await workoutsDownload.path(), 'utf8').replace(/^\uFEFF/, '');
  const workoutLines = workoutsCsv.split(/\r?\n/).filter(Boolean);
  if (!workoutLines[0]?.startsWith('date,workout,activity')) {
    throw new Error(`unexpected workouts CSV header: ${workoutLines[0]?.slice(0, 60)}`);
  }
  if (workoutLines.length < 2) throw new Error('workouts CSV has no data rows');
  if (!workoutsCsv.includes('Flow Plan')) throw new Error('workouts CSV missing "Flow Plan"');

  const [setsDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Sets (CSV)', exact: true }).click(),
  ]);
  const setsCsv = readFileSync(await setsDownload.path(), 'utf8').replace(/^\uFEFF/, '');
  const setLines = setsCsv.split(/\r?\n/).filter(Boolean);
  if (!setLines[0]?.startsWith('date,workout,exercise')) {
    throw new Error(`unexpected sets CSV header: ${setLines[0]?.slice(0, 60)}`);
  }
  if (setLines.length < 2) throw new Error('sets CSV has no data rows');
  if (!setsCsv.includes('Back Squat')) throw new Error('sets CSV missing "Back Squat"');

  await checkOverflow(page, 'settings data');
  return `workouts ${workoutLines.length - 1} rows; sets ${setLines.length - 1} rows`;
}

async function flowRun(page) {
  await startWorkout(page, baseUrl, 'Run by the sea');
  await page.getByLabel('Distance (km)').fill('5,5');
  await page.getByLabel('Duration').fill('26:30');
  await expectText(page, 'Pace: 4:49/km');
  await page.getByRole('button', { name: 'Okay', exact: true }).click();
  await finishWorkout(page);
  for (const text of ['5.5 km', '4:49/km', '26:30', '😐 Okay']) await expectText(page, text);
  if (await page.getByRole('button', { name: 'Add exercise' }).count()) {
    throw new Error('a run offers exercises');
  }
  await checkOverflow(page, 'run detail');

  // Χωρίς διάρκεια δεν επινοείται ρυθμός, άρα ούτε ρεκόρ.
  await startWorkout(page, baseUrl, 'Run without a watch');
  await page.getByLabel('Distance (km)').fill('4');
  await finishWorkout(page);
  await expectText(page, '4 km');
  if (await page.getByText(/\d\/km/).count()) throw new Error('pace without a duration');
  return 'run by name: 5.5 km in 26:30; no invented pace without a time';
}

// ───────────────────────── runner ─────────────────────────

async function shot(page, run, slug, ok) {
  const file = join(SHOTS, `run${run}-${slug}-${ok ? 'pass' : 'fail'}.png`);
  await page.screenshot({ path: file, fullPage: true }).catch(() => {});
  return file;
}

async function runStep(page, run, slug, name, fn, errors) {
  const before = errors.length;
  try {
    const detail = await fn();
    if (errors.length > before) throw new Error(`console error: ${errors[before]}`);
    const screenshot = await shot(page, run, slug, true);
    results.push({ run, slug, name, ok: true, detail, screenshot });
    console.log(`PASS [run ${run}] ${name} — ${detail}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const screenshot = await shot(page, run, slug, false);
    results.push({ run, slug, name, ok: false, detail, screenshot });
    console.log(`FAIL [run ${run}] ${name} — ${detail}`);
  }
}

const STEPS = [
  ['1-workout', '1. workout: 2 exercises × 3 sets → history', flowWorkout],
  ['2-edit-weight', '2. edit a set weight → reload persists', flowEditWeight],
  ['3-delete-set', '3. delete a set → undo restores', flowDeleteSet],
  ['4-delete-workout', '4. delete workout → gone after reload', flowDeleteWorkout],
  ['5-body', '5. body weight add → edit → delete', flowBody],
  ['6-planner-start', '6. planner today → Start from home', flowPlanner],
  ['7-csv', '7. CSV export has rows', flowCsv],
  ['8-run', '8. run from the free title → distance, pace, time', flowRun],
];

async function runOnce(run) {
  const context = await browser.newContext(device(390, 844));
  await signIn(context);
  const page = await context.newPage();
  const errors = collectErrors(page);

  const state = {};
  for (const [slug, name, flow] of STEPS) {
    await runStep(page, run, slug, name, () => flow(page, state, run), errors);
  }
  await context.close();
}

try {
  mkdirSync(SHOTS, { recursive: true });
  app = await serveApp('/tmp/anabasis-e2e-flows-build');
  baseUrl = app.url;
  browser = await launchBrowser();
  await Promise.all(Array.from({ length: RUNS }, (_, i) => runOnce(i + 1)));
} catch (error) {
  console.error(error);
  results.push({ run: 0, slug: 'setup', name: 'setup', ok: false, detail: String(error) });
} finally {
  await browser?.close();
  await app?.close();
}

const slugs = [...new Set(results.map((r) => r.slug))];
const failures = results.filter((r) => !r.ok);
const flaky = slugs.filter((slug) => {
  const oks = results.filter((r) => r.slug === slug).map((r) => r.ok);
  return oks.some(Boolean) && oks.some((ok) => !ok);
});

if (failures.length > 0) {
  console.log('\nfailures:');
  for (const failure of failures) {
    console.log(`- [run ${failure.run}] ${failure.name} — ${failure.detail}`);
    console.log(`  screenshot: ${failure.screenshot}`);
  }
}
if (flaky.length > 0) {
  console.log(`\nFLAKY steps: ${flaky.join(', ')}`);
}
console.log(
  `\nDataflows: ${results.length - failures.length}/${results.length} steps passed` +
    (flaky.length ? ` · ${flaky.length} flaky` : '') +
    ` · screenshots in ${SHOTS}`,
);
process.exitCode = failures.length > 0 || flaky.length > 0 ? 1 : 0;
