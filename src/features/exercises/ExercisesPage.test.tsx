import { describe, expect, it, beforeAll } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { chooseAction } from '@/test/menu';
import { MemoryRouter } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { ExercisesPage } from './ExercisesPage';
import { addSet, createExercise, createSkill, startWorkout } from '@/lib/db/queries';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

const wrap = (ui: React.ReactNode) => (
  <I18nextProvider i18n={i18next}>
    <MemoryRouter>{ui}</MemoryRouter>
  </I18nextProvider>
);

describe('ExercisesPage', () => {
  it('δημιουργία με δική σου κατηγορία εμφανίζεται στη λίστα κάτω από τη νέα κατηγορία', async () => {
    await createExercise({ name: 'Neck Bridge Hold', category: 'neck' });

    render(wrap(<ExercisesPage />));

    await waitFor(() => expect(screen.getByText('Neck Bridge Hold')).toBeTruthy());
    // η κατηγορία «neck» δεν υπάρχει στις builtin — πρέπει να φανεί ως δική της ομάδα
    // (heading, όχι το <option> του category filter που λέει επίσης «neck»)
    expect(screen.getByRole('heading', { name: 'neck' })).toBeTruthy();
  });

  it('η αρχειοθέτηση κρύβει την άσκηση από την ενεργή λίστα', async () => {
    await createExercise({ name: 'Isometric Wall Sit', category: 'legs' });

    render(wrap(<ExercisesPage />));
    await chooseAction('Isometric Wall Sit', 'Archive');

    await waitFor(() => expect(screen.queryByText('Isometric Wall Sit')).toBeNull());
  });

  it('το φίλτρο κατηγορίας ισχύει και για τα skills', async () => {
    await createSkill({ name: 'Pull Ladder', category: 'pull' });
    await createSkill({ name: 'Push Ladder', category: 'push' });

    render(wrap(<ExercisesPage />));
    await screen.findByText('Pull Ladder');
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'push' } });

    expect(screen.getByText('Push Ladder')).toBeTruthy();
    expect(screen.queryByText('Pull Ladder')).toBeNull();
  });

  it('η ταξινόμηση κατά σετ φέρνει πρώτη την άσκηση που κάνεις', async () => {
    const trained = await createExercise({ name: 'Zottman Curl', category: 'pull' });
    const workout = await startWorkout();
    await addSet({
      workout_id: workout.id,
      exercise_id: trained.id,
      weight_kg: 14,
      bodyweight_kg: null,
      reps: 8,
      hold_seconds: null,
    });

    render(wrap(<ExercisesPage />));
    await screen.findByText('Zottman Curl');
    const first = () => screen.getAllByRole('link')[0]!.textContent;
    expect(first()).not.toContain('Zottman Curl');
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'frequency' } });

    await waitFor(() => expect(first()).toContain('Zottman Curl'));
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'unused' } });
    expect(screen.queryByText('Zottman Curl')).toBeNull();
  });

  it('η ενοποιημένη λίστα δείχνει skill δίπλα στις ασκήσεις (οργανωτικό merge, ARCHITECTURE-V4 §4)', async () => {
    await createSkill({ name: 'Test Merge Skill', category: 'push' });

    render(wrap(<ExercisesPage />));

    await waitFor(() => expect(screen.getByText('Test Merge Skill')).toBeTruthy());
    const row = screen.getByText('Test Merge Skill').closest('li');
    expect(row).toBeTruthy();
    // η αρχειοθέτηση δουλεύει ίδια με τις ασκήσεις (ίδιο φίλτρο, ίδιο σχήμα)
    fireEvent.click(within(row as HTMLElement).getByLabelText('Archive'));
    await waitFor(() => expect(screen.queryByText('Test Merge Skill')).toBeNull());
  });

  it('το όνομα πάει στην πρόοδο, η επεξεργασία είναι στο μενού', async () => {
    const exercise = await createExercise({ name: 'Row Tap Exercise', category: 'core' });
    render(wrap(<ExercisesPage />));

    const link = (await screen.findByText('Row Tap Exercise')).closest('a');
    expect(link?.getAttribute('href')).toBe(`/exercises/${exercise.id}`);
    await chooseAction('Row Tap Exercise', 'Edit exercise');

    await waitFor(() => expect(screen.getByDisplayValue('Row Tap Exercise')).toBeTruthy());
  });
});
