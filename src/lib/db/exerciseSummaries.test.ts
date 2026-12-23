import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from './index';
import {
  addSet,
  createExercise,
  endWorkout,
  getExerciseSummaries,
  getLastPerformance,
  localDay,
  softDeleteSet,
  startWorkout,
} from './queries';
import { getCurrentUserId, setCurrentUserId } from './session';

const log = async (day: string, exerciseId: string, weight: number) => {
  const workout = await startWorkout('strength', day);
  await addSet({
    workout_id: workout.id,
    exercise_id: exerciseId,
    weight_kg: weight,
    bodyweight_kg: null,
    reps: 5,
    hold_seconds: null,
  });
  await endWorkout(workout.id);
  return workout.id;
};

/**
 * Η λίστα προόδου διαβάζει μία φορά όλα τα σετ. Ένα tombstone δεν πρέπει να
 * μετράει ως «τελευταία προπόνηση» — αλλιώς μια σβησμένη καταγραφή μένει στο badge.
 */
describe('getExerciseSummaries', () => {
  let original: string;

  beforeAll(() => {
    original = getCurrentUserId();
    setCurrentUserId('exercise-summaries-profile');
  });

  afterAll(() => setCurrentUserId(original));

  it('μετράει ζωντανό σετ και αγνοεί το soft-deleted', async () => {
    const exercise = await createExercise({ name: 'Summary only press' });
    const workout = await startWorkout('strength');
    const set = await addSet({
      workout_id: workout.id,
      exercise_id: exercise.id,
      weight_kg: 20,
      bodyweight_kg: null,
      reps: 8,
      hold_seconds: null,
    });
    await endWorkout(workout.id);

    const live = await getExerciseSummaries();
    expect(live.get(exercise.id)?.setCount).toBe(1);
    expect(live.get(exercise.id)?.lastTrainedAt).toBeTruthy();

    await softDeleteSet(set.id);
    const after = await getExerciseSummaries();
    expect(after.get(exercise.id)?.setCount ?? 0).toBe(0);

    const stored = await db.sets.get(set.id);
    expect(stored?.deleted_at).toBeTruthy();
  });

  /** Έτσι μοιάζει μια εισαγωγή ιστορικού: η παλιά προπόνηση γράφεται τελευταία. */
  it('«τελευταία φορά» είναι η μέρα της προπόνησης, όχι η μέρα που γράφτηκε', async () => {
    const exercise = await createExercise({ name: 'Backfilled press' });
    const newer = await log('2026-11-20', exercise.id, 60);
    await log('2026-03-01', exercise.id, 40);

    const summary = (await getExerciseSummaries()).get(exercise.id)!;
    expect(localDay(new Date(summary.lastTrainedAt!))).toBe('2026-11-20');
    expect(summary.setCount).toBe(2);

    const last = (await getLastPerformance(exercise.id))!;
    expect(last.weight_kg).toBe(60);
    expect(localDay(new Date(last.achieved_at))).toBe('2026-11-20');

    const before = (await getLastPerformance(exercise.id, { excludeWorkoutId: newer }))!;
    expect(before.weight_kg).toBe(40);
  });
});
