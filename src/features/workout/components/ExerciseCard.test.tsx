import { describe, expect, it, beforeAll, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { chooseAction } from '@/test/menu';
import { ExerciseCard } from './ExerciseCard';
import { db } from '@/lib/db';
import { setCurrentUserId } from '@/lib/db/session';
import { startWorkout } from '@/lib/db/queries';
import { addSet, endWorkout } from '@/lib/db/queries';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import { __resetRestTimer, remainingSeconds } from '../restTimer';
import { ToastProvider } from '@/components/ui/toast';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

beforeEach(async () => {
  setCurrentUserId('exercise-card-profile');
  await db.exercises.clear();
  await db.exercises.bulkPut(SEED_EXERCISES);
  await db.workouts.clear();
  await db.sets.clear();
});

const wrap = (ui: React.ReactNode) => <I18nextProvider i18n={i18next}>{ui}</I18nextProvider>;

const squat = SEED_EXERCISES.find((e) => e.name === 'Back Squat')!;

/**
 * Η φόρμα καταγραφής σετ ΔΕΝ πρέπει να κλείνει μετά το save (owner: ήρεμη,
 * γρήγορη καταγραφή σετ-σετ) — χωρίς dominant timer, με το βάρος να μένει
 * ίδιο ανάμεσα σε σετ, μόνο τα reps καθαρίζουν, και refocus στο reps.
 */
describe('ExerciseCard — set-by-set logging stays calm', () => {
  it('μετά το save η φόρμα μένει ανοιχτή: κρατάει βάρος ΚΑΙ reps (1 tap/σετ), refocus', async () => {
    const workout = await startWorkout('strength');

    render(
      wrap(
        <ExerciseCard
          exercise={squat}
          workoutId={workout.id}
          sets={[]}
          bodyweightKg={null}
          supersetId={null}
          onSupersetChange={vi.fn()}
        />,
      ),
    );

    const weightInput = screen.getByLabelText('Weight (kg)');
    const repsInput = screen.getByLabelText('Reps');

    fireEvent.change(weightInput, { target: { value: '100' } });
    fireEvent.change(repsInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));

    await waitFor(async () => {
      const sets = await db.sets.where('workout_id').equals(workout.id).toArray();
      expect(sets).toHaveLength(1);
    });

    // Η φόρμα ΔΕΝ έκλεισε — τα inputs είναι ακόμα εκεί (όχι το "+ Add set" κουμπί).
    expect(screen.getByLabelText('Weight (kg)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add set' })).toBeTruthy();

    // Βάρος και reps μένουν, focus πάει πίσω στα reps.
    await waitFor(() => {
      expect((screen.getByLabelText('Weight (kg)') as HTMLInputElement).value).toBe('100');
      expect((screen.getByLabelText('Reps') as HTMLInputElement).value).toBe('5');
      expect(document.activeElement).toBe(screen.getByLabelText('Reps'));
    });
  });

  it('announces a new PR through a polite live region carrying the gold-strong text', async () => {
    // Ιστορικό ώστε το επόμενο βαρύτερο σετ να «σπάσει» ρεκόρ (πρώτο σετ ποτέ
    // δεν είναι PR).
    const prior = await startWorkout('strength');
    await addSet({
      workout_id: prior.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 5, hold_seconds: null,
    });
    await endWorkout(prior.id);

    const workout = await startWorkout('strength');
    render(
      wrap(
        <ExerciseCard
          exercise={squat}
          workoutId={workout.id}
          sets={[]}
          bodyweightKg={null}
          supersetId={null}
          onSupersetChange={vi.fn()}
        />,
      ),
    );

    fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));

    const status = await screen.findByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.className).toContain('text-gold-strong');
  });
});

describe('ExerciseCard — entry friction', () => {
  const renderCard = (workoutId: string, sets: Parameters<typeof ExerciseCard>[0]['sets'] = [], onRemove?: () => void) =>
    render(
      wrap(
        <ToastProvider>
        <ExerciseCard
          exercise={squat}
          workoutId={workoutId}
          sets={sets}
          bodyweightKg={null}
          supersetId={null}
          onSupersetChange={vi.fn()}
          onRemove={onRemove}
        />
        </ToastProvider>,
      ),
    );

  it('προ-συμπληρώνει weight+reps από το προηγούμενο σετ της ίδιας προπόνησης', async () => {
    const workout = await startWorkout('strength');
    await addSet({ workout_id: workout.id, exercise_id: squat.id, weight_kg: 60, bodyweight_kg: null, reps: 8, hold_seconds: null });
    const sets = await db.sets.where('workout_id').equals(workout.id).toArray();
    renderCard(workout.id, sets);
    fireEvent.click(screen.getByRole('button', { name: /Add set/ }));
    expect((screen.getByLabelText('Weight (kg)') as HTMLInputElement).value).toBe('60');
    expect((screen.getByLabelText('Reps') as HTMLInputElement).value).toBe('8');
  });

  it('ένα σύντομο τικ δόνησης σε κάθε σετ που γράφεται (όπου υπάρχει Vibration API)', async () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    try {
      const workout = await startWorkout('strength');
      renderCard(workout.id);
      fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '60' } });
      fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '5' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
      await waitFor(() => expect(vibrate).toHaveBeenCalledTimes(1));
      // Ίδιο σετ ξανά: όχι ρεκόρ → απλό τικ.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add set' })).toHaveProperty('disabled', false));
      fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
      await waitFor(() => expect(vibrate).toHaveBeenCalledTimes(2));
      expect(vibrate).toHaveBeenLastCalledWith(12);
    } finally {
      Reflect.deleteProperty(navigator, 'vibrate');
    }
  });

  it('drop set προ-συμπληρώνει ~80% του προηγούμενου βάρους', async () => {
    const workout = await startWorkout('strength');
    await addSet({ workout_id: workout.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 8, hold_seconds: null });
    const sets = await db.sets.where('workout_id').equals(workout.id).toArray();
    renderCard(workout.id, sets);
    await chooseAction(squat.name, en.workout.addDropSet);
    await waitFor(() => {
      expect((screen.getByLabelText('Weight (kg)') as HTMLInputElement).value).toBe('80');
    });
  });

  it('το «⋯» αφαιρεί μόνο άσκηση χωρίς σετ', async () => {
    const workout = await startWorkout('strength');
    const onRemove = vi.fn();
    const { unmount } = renderCard(workout.id, [], onRemove);
    await chooseAction(squat.name, en.workout.removeExercise);
    await waitFor(() => expect(onRemove).toHaveBeenCalledTimes(1));
    unmount();

    await addSet({ workout_id: workout.id, exercise_id: squat.id, weight_kg: 60, bodyweight_kg: null, reps: 5, hold_seconds: null });
    renderCard(workout.id, await db.sets.where('workout_id').equals(workout.id).toArray(), onRemove);
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${squat.name}` }));
    expect(await screen.findByRole('button', { name: en.workout.quickLog })).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.workout.removeExercise })).toBeNull();
  });

  const putSettings = async (auto: boolean, enabled: boolean | null = true) => {
    await db.app_settings.clear();
    await db.app_settings.put({
      id: 's1', user_id: 'exercise-card-profile', default_rest_timer_seconds: 90, notify_pr: true,
      notify_session_reminder: false, notify_rest_timer: true, auto_start_rest_timer: auto, rest_timer_enabled: enabled ?? undefined, reminder_time: null,
      reminder_days: [], show_e1rm: true, weight_unit: 'kg', theme: 'dark', dashboard_cards: [],
      coach_enabled: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    } as never);
  };

  it('ξεκινά αυτόματα rest timer μετά το save όταν η ρύθμιση είναι ON', async () => {
    __resetRestTimer();
    await putSettings(true);
    const workout = await startWorkout('strength');
    renderCard(workout.id);
    await waitFor(() => expect(screen.getByLabelText('Weight (kg)')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '8' } });
    await new Promise((r) => setTimeout(r, 50)); // settings liveQuery
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
    await waitFor(() => expect(remainingSeconds()).toBeGreaterThan(80));
    __resetRestTimer();
  });

  it('ΚΛΕΙΣΤΟ εξ ορισμού (owner 820c2d5): auto_start=true χωρίς rest_timer_enabled → κανένα timer', async () => {
    __resetRestTimer();
    // Παλιός χρήστης: αποθηκευμένο auto_start=true, ο νέος κύριος διακόπτης λείπει.
    await putSettings(true, null);
    const workout = await startWorkout('strength');
    renderCard(workout.id);
    fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '8' } });
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
    await waitFor(async () => expect(await db.sets.where('workout_id').equals(workout.id).count()).toBe(1));
    expect(remainingSeconds()).toBe(0);
  });

  it('ΔΕΝ ξεκινά rest timer όταν η ρύθμιση είναι OFF', async () => {
    __resetRestTimer();
    await putSettings(false);
    const workout = await startWorkout('strength');
    renderCard(workout.id);
    fireEvent.change(screen.getByLabelText('Weight (kg)'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '8' } });
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
    await waitFor(async () => expect(await db.sets.where('workout_id').equals(workout.id).count()).toBe(1));
    expect(remainingSeconds()).toBe(0);
  });

  it('δείχνει target.notes, group badge και 1-tap Log previous σε κλειστή κάρτα προγράμματος', async () => {
    const prior = await startWorkout('strength');
    await addSet({
      workout_id: prior.id,
      exercise_id: squat.id,
      weight_kg: 115,
      bodyweight_kg: null,
      reps: 2,
      hold_seconds: null,
    });
    await endWorkout(prior.id);

    const workout = await startWorkout('strength');
    render(
      wrap(
        <ToastProvider>
          <ExerciseCard
            exercise={squat}
            workoutId={workout.id}
            sets={[]}
            bodyweightKg={null}
            startCollapsed
            target={{
              id: 'pe-1',
              program_id: 'p-1',
              program_day_id: null,
              exercise_id: squat.id,
              position: 1,
              target_sets: 4,
              target_reps: null,
              target_weight_kg: null,
              target_hold_seconds: null,
              set_type: 'normal',
              group_key: 'A',
              notes: 'Ramp 90–100kg → working 115kg',
              created_at: '',
              updated_at: '',
            }}
            supersetId={null}
            onSupersetChange={vi.fn()}
          />
        </ToastProvider>,
      ),
    );

    expect(screen.getByText('Ramp 90–100kg → working 115kg')).toBeTruthy();
    expect(screen.getByText('A')).toBeTruthy();

    const quickBtn = await screen.findByRole('button', { name: /Log 115 kg × 2/i });
    fireEvent.click(quickBtn);

    await waitFor(async () => {
      const sets = await db.sets.where('workout_id').equals(workout.id).toArray();
      expect(sets).toHaveLength(1);
      expect(sets[0]!.weight_kg).toBe(115);
      expect(sets[0]!.reps).toBe(2);
    });
  });
});

describe('ExerciseCard — κιλά μόνο όπου έχουν νόημα', () => {
  const pullUps = SEED_EXERCISES.find((e) => e.name === 'Pull-ups')!;
  const show = async (exercise: typeof squat, workoutId: string) => {
    const sets = await db.sets
      .where('workout_id')
      .equals(workoutId)
      .and((s) => s.exercise_id === exercise.id)
      .sortBy('set_number');
    return render(
      wrap(
        <ToastProvider>
          <ExerciseCard
            exercise={exercise}
            workoutId={workoutId}
            sets={sets}
            bodyweightKg={80}
            supersetId={null}
            onSupersetChange={vi.fn()}
          />
        </ToastProvider>,
      ),
    );
  };
  const addButton = () => screen.queryByRole('button', { name: 'Weight' });
  const save = async (count: number, workoutId: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }));
    await waitFor(async () =>
      expect(await db.sets.where('workout_id').equals(workoutId).count()).toBe(count),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add set' })).toHaveProperty('disabled', false),
    );
    return (await db.sets.where('workout_id').equals(workoutId).sortBy('set_number')).at(-1)!;
  };

  it('με βάρη: κιλά και επαναλήψεις, και τα κιλά χρειάζονται', async () => {
    const workout = await startWorkout('strength');
    await show(squat, workout.id);
    expect(screen.getByLabelText('Weight (kg)')).toBeTruthy();
    expect(addButton()).toBeNull();
    expect(screen.queryByText('Bodyweight')).toBeNull();
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '5' } });
    expect(screen.getByRole('button', { name: 'Add set' })).toHaveProperty('disabled', true);
  });

  it('με το σώμα: φτάνουν οι επαναλήψεις, και προσθέτεις κιλά όποτε θέλεις', async () => {
    const workout = await startWorkout('strength');
    await show(pullUps, workout.id);
    expect(screen.queryByLabelText('Added (kg)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Reps'), { target: { value: '8' } });
    expect(await save(1, workout.id)).toMatchObject({ weight_kg: null, bodyweight_kg: 80, reps: 8 });

    fireEvent.click(addButton()!);
    const added = screen.getByLabelText('Added (kg)');
    expect(document.activeElement).toBe(added);
    fireEvent.change(added, { target: { value: '20' } });
    expect(await save(2, workout.id)).toMatchObject({ weight_kg: 20, bodyweight_kg: 80 });
    for (const [n, none] of ['0', ''].entries()) {
      fireEvent.change(screen.getByLabelText('Added (kg)'), { target: { value: none } });
      expect((await save(3 + n, workout.id)).weight_kg).toBeNull();
    }
  });

  it('τα κιλά της προηγούμενης φοράς ανοίγουν μόνα τους, μέχρι να κάνεις σετ χωρίς', async () => {
    const prior = await startWorkout('strength');
    const set = { exercise_id: pullUps.id, bodyweight_kg: 80, reps: 5, hold_seconds: null };
    await addSet({ ...set, workout_id: prior.id, weight_kg: 30 });
    await endWorkout(prior.id);
    const workout = await startWorkout('strength');
    const { unmount } = await show(pullUps, workout.id);
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Added (kg)').value).toBe('30'),
    );
    unmount();

    await addSet({ ...set, workout_id: workout.id, weight_kg: null });
    await show(pullUps, workout.id);
    fireEvent.click(await screen.findByRole('button', { name: /Add set/ }));
    expect(addButton()).toBeTruthy();
    expect(screen.queryByLabelText('Added (kg)')).toBeNull();
  });

  it('η γρήγορη γραμμή διαβάζεται όπως η άσκηση: «8,6,5» είναι επαναλήψεις στις έλξεις', async () => {
    const workout = await startWorkout('strength');
    const { unmount } = await show(pullUps, workout.id);
    await chooseAction(pullUps.name, en.workout.quickLog);
    const line = () => screen.findByLabelText(en.workout.quickLog);
    fireEvent.change(await line(), { target: { value: '8,6,5' } });
    expect(screen.getByText('BW×8 · BW×6 · BW×5')).toBeTruthy();
    unmount();
    await show(squat, workout.id);
    await chooseAction(squat.name, en.workout.quickLog);
    fireEvent.change(await line(), { target: { value: '80 5,4' } });
    expect(screen.getByText('80×5 · 80×4')).toBeTruthy();
  });
});
