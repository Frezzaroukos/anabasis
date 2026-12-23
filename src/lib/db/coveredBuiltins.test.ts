import { beforeEach, describe, expect, it } from 'vitest';
import { createGoal } from './goals';
import {
  addProgramExercise,
  addSet,
  createExercise,
  createProgram,
  listAllExercises,
  listExercises,
  startWorkout,
  updateExercise,
} from './queries';
import { db } from './schema';
import { SEED_EXERCISES } from './seeds';
import { setCurrentUserId } from './session';

const builtin = SEED_EXERCISES.find((e) => e.name === 'Muscle-up')!;
const names = async () =>
  (await listExercises()).map((e) => e.name).filter((name) => /muscle/i.test(name));

beforeEach(async () => {
  setCurrentUserId('covered-builtins');
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.exercises.bulkPut(SEED_EXERCISES);
});

describe('a built-in exercise that you had already made yourself', () => {
  it('is shown once, as yours', async () => {
    expect(await names()).toEqual(['Muscle-up', 'Ring Muscle-up']);
    await createExercise({ name: 'Muscle Up' });
    expect(await names()).toEqual(['Muscle Up', 'Ring Muscle-up']);
    expect((await listAllExercises()).some((e) => e.id === builtin.id)).toBe(false);
  });

  it('comes back when you archive yours', async () => {
    const own = await createExercise({ name: 'Muscle Up' });
    await updateExercise(own.id, { is_archived: true });
    expect(await names()).toEqual(['Muscle-up', 'Ring Muscle-up']);
  });

  it.each([
    [
      'a set',
      async () => {
        const workout = await startWorkout('strength');
        await addSet({
          workout_id: workout.id,
          exercise_id: builtin.id,
          weight_kg: null,
          bodyweight_kg: null,
          reps: 3,
          hold_seconds: null,
        });
      },
    ],
    [
      'a program',
      async () => {
        const program = await createProgram('Pull', 'strength');
        await addProgramExercise(program.id, { exercise_id: builtin.id, target_sets: 3, target_reps: 5 });
      },
    ],
    [
      'a goal',
      async () => {
        await createGoal({ metric: 'reps', period: 'week', target: 5, exercise_id: builtin.id });
      },
    ],
  ])('stays visible while %s still uses it', async (_, use) => {
    await createExercise({ name: 'Muscle Up' });
    await use();
    expect(await names()).toEqual(['Muscle Up', 'Muscle-up', 'Ring Muscle-up']);
  });

  it('does not hide it from someone else on the same device', async () => {
    await createExercise({ name: 'Muscle Up' });
    setCurrentUserId('someone-else');
    expect(await names()).toEqual(['Muscle-up', 'Ring Muscle-up']);
  });
});
