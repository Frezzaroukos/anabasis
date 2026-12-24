/** Ό,τι κάνει ένας άνθρωπος μέσα στην εφαρμογή (αγγλικό περιβάλλον), κοινό για όλα τα e2e. */
import { visit } from './app.mjs';

export function expectText(page, text) {
  return page.getByText(text).first().waitFor({ state: 'visible', timeout: 8000 });
}

export function expectGone(page, text) {
  return page.getByText(text).first().waitFor({ state: 'detached', timeout: 8000 });
}

/** Open the "⋯" of a row and choose one of its actions. */
export async function chooseAction(page, name, action) {
  await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).first().click();
  const menu = page.getByRole('dialog', { name, exact: true });
  await menu.getByRole('button', { name: action, exact: true }).click();
  await menu.waitFor({ state: 'detached' });
}

/** The first weight anyone enters asks if we may keep it. */
export async function agreeToBody(page) {
  const consent = page.getByRole('dialog', { name: 'Weight and body measurements' });
  await consent.getByRole('button', { name: 'I agree', exact: true }).click();
  await consent.waitFor({ state: 'detached' });
}

/** Weight for today: agree to keep it, log it, correct it, delete it. */
export async function logBodyWeight(page) {
  const weight = page.getByRole('textbox', { name: /^Weight/ });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await weight.fill('78.5');
  await save.click();
  await agreeToBody(page);
  await expectText(page, 'Recent entries');

  const recent = page.locator('section', { has: page.getByRole('heading', { name: 'Recent entries' }) });
  const menu = recent.getByRole('button', { name: /^Actions for / }).first();
  const day = (await menu.getAttribute('aria-label')).replace('Actions for ', '');
  await chooseAction(page, day, 'Edit');
  await weight.fill('79.5');
  await save.click();
  await recent.getByText('79.5 kg').waitFor({ state: 'visible' });

  await chooseAction(page, day, 'Delete');
  const ask = page.getByRole('dialog', { name: 'Delete this measurement?' });
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await recent.waitFor({ state: 'detached' });
}

/** The sets of the open workout. Tapping one edits it. */
export const setRows = (page) => page.getByRole('button', { name: /^#\d+ .*Edit$/ });

export async function startWorkout(page, baseUrl, title) {
  await visit(page, `${baseUrl}/calendar`);
  await page.getByRole('main').getByRole('button', { name: 'Log', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('New workout').fill(title);
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForURL('**/workout/active');
}

export async function addExercise(page, name) {
  await page.getByRole('button', { name: 'Add exercise', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByPlaceholder('Search or type any exercise…').fill(name);
  const create = sheet.getByRole('button', { name: `Use "${name}"`, exact: true });
  if (await create.isVisible().catch(() => false)) {
    await create.click();
  } else {
    await sheet.getByRole('button', { name, exact: true }).click();
  }
  await sheet.waitFor({ state: 'detached' });
}

/** `sets`: ζεύγη [κιλά, επαναλήψεις]. */
export async function logSets(page, exercise, sets) {
  const card = page.getByRole('article').filter({ hasText: exercise });
  await card.waitFor({ state: 'visible', timeout: 8000 });
  // Μια άσκηση με σετ ξανανοίγει μαζεμένη.
  const weightField = card.getByLabel('Weight (kg)');
  const addSet = card.getByRole('button', { name: 'Add set', exact: true });
  await weightField.or(addSet).first().waitFor({ state: 'visible' });
  if (!(await weightField.isVisible())) await addSet.click();
  for (const [weight, reps] of sets) {
    await weightField.fill(String(weight));
    await card.getByLabel('Reps').fill(String(reps));
    await addSet.click();
    await expectText(page, `${weight}kg × ${reps}`);
    // Όσο γράφεται ένα σετ, η φόρμα είναι κλειδωμένη: ό,τι πληκτρολογηθεί τότε χάνεται.
    await card.locator('fieldset[aria-busy="false"]').waitFor({ state: 'visible' });
  }
}

export async function finishWorkout(page, { feel } = {}) {
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  const dialog = page.getByRole('dialog');
  if (feel) await dialog.getByRole('button', { name: feel, exact: true }).click();
  await dialog.getByRole('button', { name: 'Save workout', exact: true }).click();
  await page.waitForURL(/\/history\/[^/]+$/);
  await page.getByRole('button', { name: 'Edit workout', exact: true }).waitFor();
}
