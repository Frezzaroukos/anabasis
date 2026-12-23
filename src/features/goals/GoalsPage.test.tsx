import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import { setCurrentUserId } from '@/lib/db/session';
import { createGoal, listGoals } from '@/lib/db/goals';
import { createExercise, setExerciseArchived } from '@/lib/db/queries';
import { chooseAction } from '@/test/menu';
import { GoalsPage } from './GoalsPage';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

beforeEach(async () => {
  setCurrentUserId('goals-page-test-profile');
  await db.goals.clear();
  await db.workouts.clear();
});

const wrap = () => (
  <I18nextProvider i18n={i18next}>
    <MemoryRouter>
      <GoalsPage />
    </MemoryRouter>
  </I18nextProvider>
);

describe('GoalsPage — διαγραφή & αρχειοθέτηση', () => {
  it('στόχος σε άσκηση που αρχειοθετήθηκε: κρατά το όνομά της, και στη φόρμα', async () => {
    const exercise = await createExercise({ name: 'Archer Push-up' });
    await createGoal({ metric: 'top_weight', target: 20, period: 'all', exercise_id: exercise.id });
    await setExerciseArchived(exercise.id, true);
    render(wrap());
    const title = await screen.findByText(/Archer Push-up/);

    await chooseAction(title.textContent!, 'Edit');
    const form = await screen.findByRole('dialog', { name: en.goals.edit });
    expect(await within(form).findByText('Archer Push-up')).toBeTruthy();
  });

  it('η διαγραφή περνά από ConfirmDialog (δεν σβήνει αμέσως)', async () => {
    await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    render(wrap());

    await chooseAction('4 sessions / week', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete “4 sessions / week”?' });
    expect(await listGoals()).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await listGoals()).toHaveLength(0));
  });

  it('αρχειοθέτηση κρύβει τον στόχο και εμφανίζει το toggle', async () => {
    await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    render(wrap());

    await chooseAction('4 sessions / week', en.goals.archive);

    // Ο στόχος φεύγει από την ενεργή λίστα (μένει archived στη βάση).
    await waitFor(() => expect((screen.queryByText('4 sessions / week'))).toBeNull());
    const rows = await listGoals(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.is_archived).toBe(true);
    expect(rows[0]!.deleted_at).toBeNull();
    // Εμφανίστηκε το toggle για τα αρχειοθετημένα.
    expect(screen.getByText(/Show archived \(1\)/)).toBeTruthy();
  });
});
