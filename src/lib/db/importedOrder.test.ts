import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './schema';
import {
  getWorkoutDetail,
  moveSetToExercise,
  removeExerciseFromWorkout,
  softDeleteSet,
  startWorkout,
} from './queries';
import { SEED_EXERCISES } from './seeds';
import { setCurrentUserId } from './session';
import type { SetEntry } from './types';
import { restoreExerciseInWorkout, restoreSet } from './workoutRestore';

const NAMES = ['Pull-ups', 'Bench Press', 'Biceps Curls', 'Back Squat'] as const;
const [pull, bench, curls, squat] = NAMES.map((n) => SEED_EXERCISES.find((e) => e.name === n)!);
const NOON = '2025-10-09T12:00:00.000Z';

let workoutId = '';

/** Όπως έρχεται από εισαγωγή: ίδια ώρα σε όλα, αριθμοί που συνεχίζουν από άσκηση σε άσκηση. */
beforeEach(async () => {
  setCurrentUserId('imported');
  await Promise.all([db.workouts.clear(), db.sets.clear(), db.personal_records.clear()]);
  await db.exercises.bulkPut(SEED_EXERCISES);
  workoutId = (await startWorkout('strength', '2025-10-09')).id;
  const reps: [string, number][] = [
    [curls!.id, 8], [curls!.id, 7],
    [pull!.id, 5], [pull!.id, 4], [pull!.id, 3],
    [bench!.id, 2],
  ];
  await db.sets.bulkAdd(
    reps.map(([exercise_id, n], i) => ({
      id: `s${i + 1}`, workout_id: workoutId, exercise_id, set_number: i + 1, weight_kg: 20,
      bodyweight_kg: null, reps: n, rest_pause_reps: [], hold_seconds: null, set_type: 'normal',
      group_id: null, is_warmup: false, is_failure: false, notes: null, rest_seconds: null,
      created_at: NOON, updated_at: NOON, deleted_at: null,
    }) as unknown as SetEntry),
  );
});

/** «Biceps Curls 8 7 · Pull-ups 5 4 3 · …», με τη σειρά που τα βλέπει ο χρήστης. */
const shown = async () =>
  (await getWorkoutDetail(workoutId))!.exercises
    .map((e) => `${e.name} ${e.sets.map((s) => s.reps).join(' ')}`)
    .join(' · ');
const BEFORE = 'Biceps Curls 8 7 · Pull-ups 5 4 3 · Bench Press 2';

describe('προπόνηση από εισαγωγή: η σειρά των ασκήσεων αντέχει κάθε διόρθωση', () => {
  it('διαγραφή ενός σετ, και αναίρεση στη θέση του', async () => {
    expect(await shown()).toBe(BEFORE);
    await softDeleteSet('s4');
    expect(await shown()).toBe('Biceps Curls 8 7 · Pull-ups 5 3 · Bench Press 2');
    await restoreSet('s4');
    expect(await shown()).toBe(BEFORE);
  });

  it('σετ σε άλλη άσκηση, υπαρκτή ή νέα για την προπόνηση', async () => {
    await moveSetToExercise('s5', curls!.id);
    expect(await shown()).toBe('Biceps Curls 8 7 3 · Pull-ups 5 4 · Bench Press 2');
    await moveSetToExercise('s4', squat!.id);
    expect(await shown()).toBe('Biceps Curls 8 7 3 · Pull-ups 5 · Back Squat 4 · Bench Press 2');
  });

  it('αφαίρεση ολόκληρης άσκησης, και αναίρεση', async () => {
    await removeExerciseFromWorkout(workoutId, pull!.id);
    expect(await shown()).toBe('Biceps Curls 8 7 · Bench Press 2');
    await softDeleteSet('s1');
    await restoreExerciseInWorkout(workoutId, pull!.id);
    expect(await shown()).toBe('Biceps Curls 7 · Pull-ups 5 4 3 · Bench Press 2');
  });

  it('η μέρα δεν αλλάζει, και μια κανονική προπόνηση δεν ξαναγράφεται', async () => {
    await softDeleteSet('s6');
    const days = (await db.sets.toArray()).map((s) => s.created_at.slice(0, 19));
    expect(new Set(days)).toEqual(new Set(['2025-10-09T12:00:00']));
    const stamps = async () => (await db.sets.toArray()).map((s) => [s.id, s.updated_at]);
    const before = await stamps();
    await softDeleteSet('s2');
    const touched = (await stamps()).filter(([, at], i) => at !== before[i]![1]);
    expect(touched.map(([id]) => id)).toEqual(['s2']);
  });
});
