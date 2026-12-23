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
  await page.getByRole('button', { name: 'Save workout', exact: true }).click();
  const dialog = page.getByRole('dialog');
  if (feel) await dialog.getByRole('button', { name: feel, exact: true }).click();
  await dialog.getByRole('button', { name: 'Save workout', exact: true }).click();
  await page.waitForURL(/\/history\/[^/]+$/);
  await page.getByRole('button', { name: 'Edit workout', exact: true }).waitFor();
}
