import { describe, expect, it, beforeAll } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { chooseAction } from '@/test/menu';
import { recordScreens } from '@/test/screens';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { ExerciseDetailPage } from './ExerciseDetailPage';
import { setCurrentUserId } from '@/lib/db/session';
import { addSet, createExercise, endWorkout, localDay, startWorkout } from '@/lib/db/queries';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  setCurrentUserId('exercise-detail-test-profile');
});

const renderAt = (exerciseId: string) =>
  render(
    <I18nextProvider i18n={i18next}>
      <MemoryRouter initialEntries={[`/exercises/${exerciseId}`]}>
        <Routes>
          <Route path="/exercises/:exerciseId" element={<ExerciseDetailPage />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );

describe('ExerciseDetailPage', () => {
  it('δείχνει το chart (reps/βάρος/e1RM/όγκος) όταν υπάρχουν ≥2 sessions', async () => {
    const ex = await createExercise({ name: 'Detail Chart Squat', category: 'legs' });

    const w1 = await startWorkout('strength', '2026-01-01');
    await addSet({
      workout_id: w1.id, exercise_id: ex.id,
      weight_kg: 80, bodyweight_kg: null, reps: 5, hold_seconds: null,
    });
    await endWorkout(w1.id);

    const w2 = await startWorkout('strength', '2026-01-08');
    await addSet({
      workout_id: w2.id, exercise_id: ex.id,
      weight_kg: 70, bodyweight_kg: null, reps: 5, hold_seconds: null,
    });
    await endWorkout(w2.id);

    const screens = recordScreens();
    renderAt(ex.id);
    await waitFor(() => expect(screen.getByText('Detail Chart Squat')).toBeTruthy());
    // Η σελίδα εμφανίζεται ολόκληρη, όχι με το «τελευταία φορά» να τη σπρώχνει μετά.
    expect(
      screens.filter((text) => text.includes(ex.name) && !text.includes('Last performed')),
    ).toEqual([]);

    // 4 μετρικά toggles
    expect(screen.getByText('Reps')).toBeTruthy();
    expect(screen.getByText('Top set')).toBeTruthy();
    expect(screen.getByText('Est. 1RM')).toBeTruthy();
    expect(screen.getByText('Volume')).toBeTruthy();

    await waitFor(() => expect(screen.getByText(/2 sessions/)).toBeTruthy());
    // best (top weight) = 80kg, ΟΧΙ 70 (το τελευταίο) — απόδειξη ότι δείχνει
    // το καλύτερο της περιόδου, δεν είναι απλά «τελευταίο σετ»
    // Το headline είναι count-up animation (0→80)· υπό φόρτο τεστ το rAF
    // αργεί, οπότε δίνουμε γενναιόδωρο παράθυρο αντί να πιάνουμε ενδιάμεση τιμή.
    await waitFor(
      () => expect(screen.getByTestId('exercise-best-value').textContent).toContain('80'),
      { timeout: 6000 },
    );
    // «last performed» δείχνει το ΤΕΛΕΥΤΑΙΟ σετ (70kg), διαφορετικό από το best
    expect(await screen.findByText(/Last performed/)).toBeTruthy();
    expect(screen.getByText(/70 kg/)).toBeTruthy();
  });

  it('άσκηση που έχεις να κάνεις πάνω από χρόνο δείχνει το ιστορικό της, όχι «δεν έχει»', async () => {
    const ex = await createExercise({ name: 'Old Machine', category: 'core' });
    for (const [monthsAgo, weight_kg] of [[15, 90], [14, 110]] as const) {
      const day = new Date();
      day.setMonth(day.getMonth() - monthsAgo);
      const w = await startWorkout('strength', localDay(day));
      await addSet({
        workout_id: w.id, exercise_id: ex.id, weight_kg, bodyweight_kg: null, reps: 5, hold_seconds: null,
      });
      await endWorkout(w.id);
    }
    renderAt(ex.id);
    expect(await screen.findByText(/2 sessions/)).toBeTruthy();
    expect(screen.queryByText(en.exercises.detail.noHistory)).toBeNull();

    // Σε μικρότερο διάστημα εξηγεί γιατί είναι άδειο, και ο δρόμος πίσω μένει.
    fireEvent.click(screen.getByRole('button', { name: en.progress.range['3m'] }));
    expect(await screen.findByText(en.progress.sparseRange)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.progress.range.all }));
    expect(await screen.findByText(/2 sessions/)).toBeTruthy();
  });

  it('άσκηση που σβήστηκε: το λέει, δεν μένει στη «φόρτωση»', async () => {
    renderAt('gone');
    expect(await screen.findByText(en.exercises.notFound)).toBeTruthy();
  });

  it('empty state όταν υπάρχει <2 σετ ιστορικού', async () => {
    const ex = await createExercise({ name: 'Fresh Never Logged', category: 'core' });
    renderAt(ex.id);

    await waitFor(() => expect(screen.getByText('Fresh Never Logged')).toBeTruthy());
    expect(screen.getByText(en.exercises.detail.noHistory)).toBeTruthy();
  });

  it('η επεξεργασία είναι στο μενού της άσκησης', async () => {
    const ex = await createExercise({ name: 'Editable From Detail', category: 'push' });
    renderAt(ex.id);

    await chooseAction('Editable From Detail', 'Edit exercise');
    await waitFor(() => expect(screen.getByDisplayValue('Editable From Detail')).toBeTruthy());
  });
});
