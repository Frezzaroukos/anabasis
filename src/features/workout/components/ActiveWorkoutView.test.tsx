import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { ToastProvider } from '@/components/ui/toast';
import { bootstrapDB } from '@/lib/db';
import {
  addProgramExercise,
  addSet,
  createExercise,
  createProgram,
  setExerciseArchived,
  startWorkoutFromProgram,
} from '@/lib/db/queries';
import { ActiveWorkoutView } from './ActiveWorkoutView';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  await bootstrapDB();
});

describe('ActiveWorkoutView', () => {
  it('δείχνει και τις ασκήσεις που αρχειοθέτησες: όσες έχει το πρόγραμμα και όσες έχουν σετ', async () => {
    const planned = await createExercise({ name: 'Archived Planned Row' });
    const logged = await createExercise({ name: 'Archived Logged Curl' });
    const program = await createProgram('Pull day');
    await addProgramExercise(program.id, { exercise_id: planned.id, target_sets: 3 });
    const started = await startWorkoutFromProgram(program.id);
    await addSet({
      workout_id: started!.workout.id, exercise_id: logged.id,
      weight_kg: 12, bodyweight_kg: null, reps: 10, hold_seconds: null,
    });
    await setExerciseArchived(planned.id, true);
    await setExerciseArchived(logged.id, true);

    render(
      <I18nextProvider i18n={i18next}>
        <MemoryRouter>
          <ToastProvider>
            <ActiveWorkoutView workout={started!.workout} visible />
          </ToastProvider>
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(await screen.findByText('Archived Planned Row')).toBeTruthy();
    expect(await screen.findByText('Archived Logged Curl')).toBeTruthy();
  });
});
