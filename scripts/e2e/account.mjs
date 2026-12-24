#!/usr/bin/env node
/**
 * Λογαριασμοί και πρόσβαση, με τον πραγματικό server και μια άδεια βάση: εγγραφή,
 * δύο συσκευές, λήξη δοκιμής, πληρωμή, κωδικοί του διαχειριστή, φίλοι, όνομα και κωδικός,
 * αποσύνδεση, διαγραφή.
 *
 * Το Stripe δεν καλείται ποτέ: πλάνα και Checkout απαντιούνται εδώ, και το webhook
 * παίζεται με μία εγγραφή στη βάση. Ο server ξεκινά μόνο με τις μεταβλητές που
 * γράφονται παρακάτω, άρα κανένα κλειδί του υπολογιστή δεν φτάνει ως αυτόν.
 *
 * Usage: npm run e2e:account     E2E_API_BIN=<έτοιμος server> για να μη χτιστεί
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import {
  BILLING_CONFIG,
  BROWSER,
  checkOverflow,
  collectErrors,
  device,
  launchBrowser,
  reload,
  ROOT,
  serveApp,
  visit,
} from '../lib/app.mjs';
import {
  addExercise,
  agreeToBody,
  chooseAction,
  expectGone,
  expectText,
  finishWorkout,
  logSets,
  startWorkout,
} from '../lib/steps.mjs';

const SHOTS = `/tmp/anabasis-e2e-account/${BROWSER}`;
const WORK = mkdtempSync(join(tmpdir(), 'anabasis-account-'));
const DB = join(WORK, 'anabasis.db');
let password = 'a-long-test-password';
const NEW_PASSWORD = 'another-long-password';
const ADMIN = 'admin@example.com';
const DAY_MS = 86_400_000;

let app;
let api;
let browser;

// ───────────────────────── server ─────────────────────────

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

function serverBinary() {
  if (process.env.E2E_API_BIN) return process.env.E2E_API_BIN;
  execFileSync('cargo', ['build', '--quiet'], { cwd: join(ROOT, 'server'), stdio: 'inherit' });
  return join(ROOT, 'server/target/debug/anabasis-api');
}

async function startServer() {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(serverBinary(), [], {
    stdio: 'inherit',
    env: {
      HOME: WORK,
      RUST_LOG: 'warn',
      ANABASIS_DB_PATH: DB,
      ANABASIS_API_PORT: String(port),
      ANABASIS_ADMIN_EMAIL: ADMIN,
      ANABASIS_REQUIRE_PLAN: '1',
      ANABASIS_PLANS_FROM: 'always',
      ANABASIS_PASSWORD_SIGNUP: '1',
    },
  });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const up = await fetch(`${url}/api/auth/oauth/providers`).catch(() => null);
    if (up?.ok) return { url, stop: () => child.kill('SIGTERM') };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill('SIGTERM');
  throw new Error('the server did not start');
}

function sql(query, ...params) {
  const db = new DatabaseSync(DB);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    return db.prepare(query).all(...params);
  } finally {
    db.close();
  }
}

/** Περιμένει ώσπου το `check` να γυρίσει κάτι αληθινό. */
async function until(what, check, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

/** Οι γραμμές ενός πίνακα όπως τις έχει ο server για αυτόν τον λογαριασμό. */
const cloudRows = (email, table, { deleted = false } = {}) =>
  sql(
    `SELECT payload FROM sync_rows JOIN accounts ON accounts.id = account_id
     WHERE email = ? AND tbl = ? AND deleted = ?`,
    email,
    table,
    Number(deleted),
  ).map((row) => JSON.parse(row.payload));

/** Πάει την εγγραφή `days` μέρες πίσω, αντί να περιμένουμε να λήξει η δοκιμή. */
const signedUpDaysAgo = (email, days) =>
  sql(
    'UPDATE accounts SET created_at = ? WHERE email = ? RETURNING id',
    new Date(Date.now() - days * DAY_MS).toISOString(),
    email,
  );

// ───────────────────────── συσκευές ─────────────────────────

async function newDevice(name, width, height, options) {
  const context = await browser.newContext({ ...device(width, height), ...options });
  context.setDefaultTimeout(10_000);
  if (BROWSER === 'firefox') await context.route('**/favicon.svg*', (route) => route.abort());
  const page = await context.newPage();
  // Αυτά τα γράφει ο ίδιος ο browser, όχι η εφαρμογή: για κάθε κλήση χωρίς δίκτυο ή χωρίς
  // πρόσβαση, και (WebKit) για κάθε κλήση που κόβεται επειδή άλλαξε σελίδα.
  const errors = collectErrors(
    page,
    (text) =>
      text.startsWith('Failed to load resource') || text.endsWith('due to access control checks.'),
  );
  return { name, context, page, errors };
}

const goto = (page, path) => visit(page, `${app.url}${path}`);

/**
 * Το κινητό μπαίνει στην τσέπη και ξαναβγαίνει. Τότε στέλνει η εφαρμογή ό,τι
 * εκκρεμεί, αλλιώς 15 δευτερόλεπτα μετά την τελευταία αλλαγή.
 */
async function pocket(page) {
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
}

async function submitPassword(page, email, button) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: button, exact: true }).click();
}

/** Μία φορά ανά λογαριασμό, πριν ανοίξει η εφαρμογή. */
async function agree(page) {
  const box = page.getByRole('checkbox', { name: /16 or older/ });
  const go = page.getByRole('button', { name: 'Continue', exact: true });
  await box.waitFor();
  if (await box.isChecked()) throw new Error('the box was already ticked');
  await go.click();
  await expectText(page, 'Tick the box to continue.');
  await box.check();
  await go.click();
  await box.waitFor({ state: 'detached' });
}

async function signUp(page, email) {
  await goto(page, '/login');
  await submitPassword(page, email, 'Create account');
  await agree(page);
  const setup = page.getByRole('dialog', { name: 'Set up your log' });
  await setup.getByRole('button', { name: 'Start', exact: true }).click();
  await expectGone(page, 'Set up your log');
}

/** Μπαίνει και περιμένει να έρθουν όλα· πριν από αυτό, μια νέα φόρτωση τα κόβει στη μέση. */
async function logIn(page, lastWorkout) {
  await submitPassword(page, ME, 'Log in');
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('anabasis.sync') ?? '{}').lastSyncAt,
  );
  await expectText(page, lastWorkout);
}

async function openHistory(page, title) {
  await goto(page, '/history');
  await expectText(page, title);
}

// ───────────────────────── ροές ─────────────────────────

const ME = 'athlete@example.com';
const FRIEND = 'friend@example.com';
const RENAMED = 'Strict Press';

async function visitor({ phone: { page } }) {
  await goto(page, '/');
  await page.getByRole('link', { name: 'Log in', exact: true }).first().click();
  await page.waitForURL('**/login');
  await goto(page, '/exercises');
  await expectText(page, 'Log in or sign up');
  return 'landing at /, everything else asks for an account';
}

async function firstSignUp({ phone: { page }, shot }) {
  await submitPassword(page, ME, 'Create account');
  await expectText(page, 'Before you start');
  await shot('agree');
  await agree(page);
  await expectText(page, 'Set up your log');
  await shot('setup');
  await page.getByRole('button', { name: /^Upper/ }).click();
  const setup = page.getByRole('dialog', { name: 'Set up your log' });
  await setup.getByRole('button', { name: 'Start', exact: true }).click();
  await expectGone(page, 'Set up your log');
  // Γυρίζει εκεί που πήγαινε πριν του ζητηθεί λογαριασμός.
  await page.waitForURL('**/exercises');
  await pocket(page);
  await until('the program in the cloud', () => cloudRows(ME, 'programs').length === 1);
  await goto(page, '/programs');
  await expectText(page, cloudRows(ME, 'programs')[0].name);
  return 'account, first program and back to the page that was asked for';
}

async function secondDevice({ phone, laptop, shot }) {
  await startWorkout(phone.page, app.url, 'From the phone');
  await addExercise(phone.page, 'Back Squat');
  await logSets(phone.page, 'Back Squat', [[60, 5], [65, 5]]);
  await finishWorkout(phone.page);
  await pocket(phone.page);
  await until('2 sets in the cloud', () => cloudRows(ME, 'sets').length === 2);

  await goto(laptop.page, '/history');
  await submitPassword(laptop.page, ME, 'Log in');
  await laptop.page.waitForURL('**/history');
  await expectText(laptop.page, 'From the phone');
  // Ο λογαριασμός έχει ήδη στηθεί: η δεύτερη συσκευή δεν ρωτά ξανά τίποτα.
  for (const question of ['Set up your log', 'Before you start']) {
    if (await laptop.page.getByText(question).isVisible()) {
      throw new Error(`the second device asked again: ${question}`);
    }
  }

  // Μια προπόνηση που ξεκινά στον υπολογιστή φαίνεται στο κινητό χωρίς να το σκεπάζει.
  await startWorkout(laptop.page, app.url, 'Half here');
  await addExercise(laptop.page, 'Back Squat');
  await logSets(laptop.page, 'Back Squat', [[50, 5]]);
  await pocket(laptop.page);
  await until('the open workout in the cloud', () => cloudRows(ME, 'sets').length === 3);
  await goto(phone.page, '/history');
  await expectText(phone.page, 'From the phone');
  const back = phone.page.getByRole('link', { name: /^Half here.*Continue$/ });
  await back.waitFor({ state: 'visible' });
  await shot('open-workout');
  await back.click();
  await logSets(phone.page, 'Back Squat', [[55, 5]]);
  await finishWorkout(phone.page);
  await pocket(phone.page);
  await until('4 sets in the cloud', () => cloudRows(ME, 'sets').length === 4);
  return 'a workout starts on one device and is finished on the other';
}

async function offlineWork({ phone, laptop }) {
  await goto(phone.page, '/body');
  await phone.context.setOffline(true);
  await phone.page.getByRole('textbox', { name: /^Weight/ }).fill('81.5');
  await phone.page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await agreeToBody(phone.page);
  await expectText(phone.page, '81.5 kg');
  await pocket(phone.page);
  if (cloudRows(ME, 'body_metrics').length > 0) throw new Error('it was sent while offline');

  await phone.context.setOffline(false);
  await until('the body weight in the cloud', () => cloudRows(ME, 'body_metrics').length === 1);
  await goto(laptop.page, '/body');
  await expectText(laptop.page, '81.5 kg');
  return 'a weight logged with no signal reaches the other device';
}

/** Παίρνει πίσω το «συμφωνώ»: ούτε ο server ούτε η άλλη συσκευή κρατούν πόσο ζύγιζε. */
async function bodyDeleted({ phone, laptop }) {
  await goto(laptop.page, '/settings/data');
  await laptop.page.getByRole('button', { name: 'Stop and delete them', exact: true }).click();
  const ask = laptop.page.getByRole('dialog', { name: 'Delete weight and measurements?' });
  await ask.getByRole('button', { name: 'Stop and delete them', exact: true }).click();
  await expectText(laptop.page, 'We do not keep them.');
  await pocket(laptop.page);
  // Και η σβησμένη γραμμή μένει στον server: πρέπει να είναι άδεια.
  await until('an empty, deleted measurement in the cloud', () => {
    const [row] = cloudRows(ME, 'body_metrics', { deleted: true });
    return row && row.weight_kg == null && cloudRows(ME, 'body_metrics').length === 0;
  });
  const weighed = cloudRows(ME, 'sets').filter((set) => set.bodyweight_kg != null);
  if (weighed.length > 0) throw new Error('a set still remembers the body weight');
  await goto(phone.page, '/body');
  await expectGone(phone.page, '81.5 kg');
  return 'taking the consent back empties the account and the other device';
}

/** Οι έτοιμες ασκήσεις υπάρχουν σε κάθε συσκευή· ό,τι αλλάζει κάποιος σε αυτές είναι δικό του. */
async function ownLibrary({ phone, laptop }) {
  await goto(laptop.page, '/exercises');
  await chooseAction(laptop.page, 'Overhead Press', 'Edit exercise');
  const form = laptop.page.getByRole('dialog');
  await form.getByLabel('Name', { exact: true }).fill(RENAMED);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await form.waitFor({ state: 'detached' });
  await pocket(laptop.page);
  await until('the new name in the cloud', () => cloudRows(ME, 'exercises').length === 1);
  await goto(phone.page, '/exercises');
  await expectText(phone.page, RENAMED);
  return 'a built-in exercise renamed on one device has the new name on the other';
}

async function trialEnds({ phone, laptop, shot }) {
  // Στον υπολογιστή έχει μόλις αρχίσει προπόνηση όταν λήγει η δοκιμή.
  await startWorkout(laptop.page, app.url, 'Last one');
  await addExercise(laptop.page, 'Back Squat');
  await logSets(laptop.page, 'Back Squat', [[70, 3]]);
  signedUpDaysAgo(ME, 15);

  await goto(phone.page, '/history');
  await expectText(phone.page, 'Your free trial has ended');
  await shot('trial-ended');
  await checkOverflow(phone.page, 'plans');
  const [download] = await Promise.all([
    phone.page.waitForEvent('download'),
    phone.page.getByRole('button', { name: 'Download my data', exact: true }).click(),
  ]);
  if (!readFileSync(await download.path(), 'utf8').includes('From the phone')) {
    throw new Error('the download has no workout');
  }

  await reload(laptop.page);
  await logSets(laptop.page, 'Back Squat', [[72.5, 3]]);
  if (await laptop.page.getByRole('link', { name: 'Month', exact: true }).isVisible()) {
    throw new Error('the rest of the app is open after the trial');
  }
  await laptop.page.getByRole('button', { name: 'Finish', exact: true }).click();
  const confirm = laptop.page.getByRole('dialog');
  await confirm.getByRole('button', { name: 'Save workout', exact: true }).click();
  // Με το που αποθηκεύεται η προπόνηση, τη θέση της παίρνουν τα πλάνα.
  await expectText(laptop.page, 'Your free trial has ended');
  await pocket(laptop.page);
  await until('the last workout in the cloud', () => cloudRows(ME, 'sets').length === 6);
  return 'pages close, the data can be taken out, an open workout can be finished';
}

async function payment({ phone: { page }, shot }) {
  await page.route('**/api/billing/config', (route) => route.fulfill({ json: BILLING_CONFIG }));
  await page.route('**/api/billing/checkout', (route) =>
    route.fulfill({ json: { url: `${app.url}/settings/account?billing=success&plan=founding` } }),
  );
  await goto(page, '/plans');
  await expectText(page, '€49.99');
  await shot('plans');
  await page.getByRole('radio', { name: /^Lifetime/ }).check({ force: true });
  await page.getByRole('button', { name: 'Continue to payment', exact: true }).click();
  await page.waitForURL('**/settings/account?billing=success**');
  await expectText(page, 'Confirming your payment');

  // Ό,τι γράφει ο server όταν φτάσει το webhook του Stripe.
  sql(
    `UPDATE accounts SET plan = 'pro', plan_source = 'stripe', plan_expires_at = NULL
     WHERE email = ? RETURNING id`,
    ME,
  );
  await expectText(page, 'Payment received. You have full access.');
  await shot('paid');
  await openHistory(page, 'Last one');
  return 'back from checkout, the payment is noticed and everything opens';
}

/** Ο διαχειριστής φτιάχνει κωδικό· γυρίζει ο σύνδεσμος που στέλνει. */
async function makeCode(page, note, choose) {
  await page.getByRole('button', { name: 'New code', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'New code' });
  await choose(sheet);
  await sheet.getByLabel(/^For whom/).fill(note);
  await sheet.getByRole('button', { name: 'Create the code', exact: true }).click();
  const link = await sheet.getByText(/\/code\/ANB-/).textContent();
  await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();
  await sheet.waitFor({ state: 'detached' });
  await expectText(page, note);
  return new URL(link).pathname;
}

async function codes({ friend: { page }, admin, shot }) {
  await signUp(page, FRIEND);
  signedUpDaysAgo(FRIEND, 15);
  await signUp(admin.page, ADMIN);
  await goto(admin.page, '/admin');
  await expectText(admin.page, ME);
  const free = await makeCode(admin.page, 'For a friend', (sheet) =>
    sheet.getByRole('radio', { name: 'Until I stop it' }).click(),
  );
  await checkOverflow(admin.page, 'admin');
  await admin.page.screenshot({ path: join(SHOTS, '8-codes-admin.png') });

  // Χωρίς πακέτο και με λάθος κωδικό δεν ανοίγει τίποτα.
  await goto(page, '/calendar');
  await expectText(page, 'Your free trial has ended');
  await page.getByRole('button', { name: 'I have a code', exact: true }).click();
  await page.getByLabel('Code', { exact: true }).fill('ANB-00000-00000');
  await page.getByRole('button', { name: 'Use it', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await shot('wrong');

  await goto(page, free);
  await expectText(page, 'Free, with no end date');
  await checkOverflow(page, 'code page');
  await shot('link');
  await page.getByRole('button', { name: 'Use the code', exact: true }).click();
  await page.getByRole('main').getByRole('button', { name: 'Start', exact: true }).first().waitFor();

  // Ο διαχειριστής το τελειώνει όποτε θέλει, και τότε κλείνει ξανά.
  const access = async (choose) => {
    await reload(admin.page);
    const card = admin.page.locator('section', { hasText: FRIEND }).last();
    await card.getByRole('button', { name: /^(Change|Give) access$/ }).click();
    await choose(admin.page.getByRole('dialog', { name: FRIEND }));
    await admin.page.getByRole('dialog', { name: FRIEND }).waitFor({ state: 'detached' });
  };
  await access((sheet) => sheet.getByRole('button', { name: 'End now', exact: true }).click());
  await goto(page, '/calendar');
  await expectText(page, 'Your plan has ended');

  // Έκπτωση: δεν ανοίγει την εφαρμογή, αλλάζει τις τιμές.
  await page.route('**/api/billing/config', (route) => route.fulfill({ json: BILLING_CONFIG }));
  const discount = await makeCode(admin.page, 'Half price', async (sheet) => {
    await sheet.getByText('Discount', { exact: true }).click();
    await sheet.getByRole('button', { name: '50%', exact: true }).click();
  });
  await goto(page, discount);
  await page.getByRole('button', { name: 'Use the code', exact: true }).click();
  await page.waitForURL('**/plans');
  await expectText(page, '50% off the first payment');
  await expectText(page, '€24.99');
  await checkOverflow(page, 'plans with a discount');
  await shot('discount');
  await goto(page, '/calendar');
  await expectText(page, 'Your plan has ended');

  await access(async (sheet) => {
    await sheet.getByRole('radio', { name: '30 days', exact: true }).click();
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  });
  await goto(page, '/calendar');
  await page.getByRole('main').getByRole('button', { name: 'Log', exact: true }).waitFor();
  return 'free by link, ended by the admin, a discount on the plans, access given again';
}

/** Ο σύνδεσμος που θα έβγαζε το κουμπί, χωρίς το πρόχειρο του υπολογιστή που τρέχει τα e2e. */
async function inviteLink(page) {
  await page.evaluate(() => {
    delete Navigator.prototype.share;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => void (window.copied = text) },
    });
  });
  await page.getByRole('button', { name: /^(Copy link|Send the link)$/ }).click();
  const link = await page.waitForFunction(() => window.copied).then((copied) => copied.jsonValue());
  await page.keyboard.press('Escape');
  return link;
}

async function friends({ phone, friend, shot }) {
  await goto(phone.page, '/friends');
  await phone.page.getByRole('button', { name: 'Invite a friend', exact: true }).click();
  await phone.page.getByRole('img', { name: 'QR code with your invite link' }).waitFor();
  const link = await inviteLink(phone.page);

  await visit(friend.page, link);
  await friend.page.getByRole('button', { name: 'Climb together', exact: true }).click();
  await friend.page.waitForURL('**/friends');
  await friend.page.getByRole('button', { name: /No name/ }).waitFor();
  await checkOverflow(friend.page, 'friends');
  await shot('mountain');

  await goto(phone.page, '/friends');
  await phone.page.getByRole('button', { name: /No name/ }).click();
  await chooseAction(phone.page, 'No name', 'Block');
  await phone.page
    .getByRole('dialog', { name: 'Block No name?' })
    .getByRole('button', { name: 'Block', exact: true })
    .click();
  await expectText(phone.page, 'The mountain is better with company');
  await expectText(phone.page, '1 blocked account');

  // Ο άλλος δεν ειδοποιείται· απλώς δεν υπάρχει πια κανείς εκεί, ούτε με τον σύνδεσμο.
  await visit(friend.page, link);
  await expectText(friend.page, 'This invite no longer works');
  await goto(friend.page, '/friends');
  await expectText(friend.page, 'The mountain is better with company');
  return 'one link makes two people friends, and a block undoes it for both';
}

async function nameAndPassword({ phone, laptop, shot }) {
  const { page } = phone;
  await goto(page, '/me');
  await page.getByRole('main').getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Name', { exact: true }).fill('Νίκη Παπά');
  await form.getByRole('button', { name: 'Use niki_papa' }).click();
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('heading', { name: 'Νίκη Παπά' }).waitFor();
  await expectText(page, '@niki_papa');
  await checkOverflow(page, 'profile');
  await shot('profile');
  await pocket(page);
  await until('the name in the cloud', () => cloudRows(ME, 'users')[0]?.display_name === 'Νίκη Παπά');
  await goto(laptop.page, '/');
  await expectText(laptop.page, /Good (morning|afternoon|evening), Νίκη Παπά/);

  await goto(page, '/settings/account');
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  await page.getByLabel('Current password').fill('not-this-one');
  await page.getByLabel('New password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.getByLabel('Current password').fill(password);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByLabel('New password').waitFor({ state: 'detached' });

  // Ό,τι ήταν συνδεδεμένο αλλού ζητά τον καινούργιο.
  await laptop.page.goto(`${app.url}/history`);
  await laptop.page.waitForURL('**/login**');
  password = NEW_PASSWORD;
  await logIn(laptop.page, 'Last one');
  return 'one name on every device, and a new password signs the others out';
}

async function logOutAndIn({ phone: { page } }) {
  await goto(page, '/settings/account');
  await page.getByRole('button', { name: 'Log out', exact: true }).last().click();
  await page.waitForURL('**/login');
  await expectText(page, 'Log in or sign up');
  const left = await page.evaluate(async (renamed) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('anabasis');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = (table) =>
      new Promise((resolve) => {
        db.transaction(table).objectStore(table).getAll().onsuccess = (e) =>
          resolve(e.target.result);
      });
    const mine = [
      ...(await rows('workouts')),
      ...(await rows('sets')),
      ...(await rows('body_metrics')),
      ...(await rows('exercises')).filter((exercise) => exercise.name === renamed),
    ];
    db.close();
    return mine.length;
  }, RENAMED);
  if (left > 0) throw new Error(`${left} rows stayed on the device after logging out`);

  await logIn(page, 'Last one');
  await openHistory(page, 'From the phone');
  await expectText(page, 'Last one');
  await goto(page, '/exercises');
  await expectText(page, RENAMED);
  if (cloudRows(ME, 'sets').length !== 6) throw new Error('sets were lost in the cloud');
  return 'logging out empties the device, logging in brings everything back';
}

/** Όπως στο γυμναστήριο χωρίς σήμα: η εφαρμογή ανοίγει από την αρχή με τον server νεκρό. */
async function offlineStart({ tablet: { page } }) {
  await goto(page, '/login');
  await logIn(page, 'Last one');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const before = cloudRows(ME, 'sets').length;

  app.setOnline(false);
  try {
    for (const path of ['/', '/calendar', '/progress', '/skills', '/body', '/settings/account']) {
      await goto(page, path);
      await page.locator('h1').first().waitFor();
    }
    await goto(page, '/history');
    await expectText(page, 'From the phone');
    await startWorkout(page, app.url, 'No signal');
    await addExercise(page, 'Back Squat');
    await logSets(page, 'Back Squat', [[62.5, 4]]);
    await reload(page);
    await expectText(page, '62.5kg × 4');
  } finally {
    app.setOnline(true);
  }
  await finishWorkout(page);
  await pocket(page);
  await until('the offline set in the cloud', () => cloudRows(ME, 'sets').length === before + 1);
  return 'every page opens without a server, and the set logged there reaches the cloud';
}

async function deleteAccount({ phone, laptop, shot }) {
  const { page } = phone;
  await goto(page, '/settings/account');
  await page.getByRole('button', { name: 'Delete account', exact: true }).click();
  await page.getByLabel('Type your email to confirm').fill(ME);
  // Όποιος βρήκε το κινητό ανοιχτό δεν ξέρει τον κωδικό.
  await page.getByLabel('Current password').fill('not-this-one');
  await page.getByRole('button', { name: 'Delete forever', exact: true }).click();
  await expectText(page, "The current password isn't right.");
  await shot('delete');
  await page.getByLabel('Current password').fill(password);
  await page.getByRole('button', { name: 'Delete forever', exact: true }).click();
  await page.waitForURL('**/login');
  const [{ rows }] = sql(
    'SELECT count(*) AS rows FROM sync_rows WHERE account_id NOT IN (SELECT id FROM accounts)',
  );
  const [{ accounts }] = sql('SELECT count(*) AS accounts FROM accounts WHERE email = ?', ME);
  if (rows > 0 || accounts > 0) throw new Error(`left on the server: ${accounts}, ${rows} rows`);

  await laptop.page.goto(`${app.url}/history`);
  await laptop.page.waitForURL('**/login**');

  // Μία δοκιμή ανά άνθρωπο: όποιος ξαναγράφεται συνεχίζει την πρώτη, που έχει τελειώσει.
  const longAgo = new Date(Date.now() - 30 * DAY_MS).toISOString();
  sql('UPDATE trial_starts SET started_at = ? RETURNING email_key', longAgo);
  await submitPassword(page, ME, 'Create account');
  await agree(page);
  await expectText(page, 'Your free trial has ended');
  return 'it asks for the password, nothing is left on the server, and no second free trial';
}

const FLOWS = [
  ['1-visitor', visitor],
  ['2-sign-up', firstSignUp],
  ['3-second-device', secondDevice],
  ['4-offline', offlineWork],
  ['4b-body-deleted', bodyDeleted],
  ['5-own-library', ownLibrary],
  ['6-trial-ends', trialEnds],
  ['7-payment', payment],
  ['8-codes', codes],
  ['9-friends', friends],
  ['10-name-and-password', nameAndPassword],
  ['11-log-out-and-in', logOutAndIn],
  ['12-offline-start', offlineStart],
  ['13-delete-account', deleteAccount],
];

// ───────────────────────── runner ─────────────────────────

let failed = 0;
try {
  mkdirSync(SHOTS, { recursive: true });
  api = await startServer();
  app = await serveApp('/tmp/anabasis-e2e-account-build', { api: api.url });
  browser = await launchBrowser();
  const devices = {
    phone: await newDevice('phone', 390, 844),
    laptop: await newDevice('laptop', 1280, 800),
    friend: await newDevice('friend', 320, 640),
    admin: await newDevice('admin', 820, 1180),
    tablet: await newDevice('tablet', 768, 1024, { serviceWorkers: 'allow' }),
  };
  const everyDevice = Object.values(devices);
  // Ό,τι βλέπει ο άνθρωπος στην οθόνη του, όχι ολόκληρη η σελίδα.
  const capture = (page, file) => page.screenshot({ path: join(SHOTS, `${file}.png`) });

  for (const [name, flow] of FLOWS) {
    const subject = [codes, friends].includes(flow) ? devices.friend : devices.phone;
    const shot = (label) => capture(subject.page, `${name}-${label}`);
    try {
      const detail = await flow({ ...devices, shot });
      const error = everyDevice.flatMap((d) => d.errors.map((e) => `${d.name}: ${e}`))[0];
      if (error) throw new Error(error);
      console.log(`PASS ${name} — ${detail}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL ${name} — ${error instanceof Error ? error.message : error}`);
      for (const d of everyDevice) {
        d.errors.length = 0;
        await capture(d.page, `${name}-FAIL-${d.name}`).catch(() => {});
      }
    }
  }
} catch (error) {
  failed += 1;
  console.error(error);
} finally {
  await browser?.close();
  await app?.close();
  api?.stop();
  rmSync(WORK, { recursive: true, force: true });
}

console.log(`\nAccount flows (${BROWSER}): ${failed === 0 ? 'PASS' : `${failed} failed`} · ${SHOTS}`);
process.exitCode = failed === 0 ? 0 : 1;
