import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './schema';
import { addSet, startWorkout } from './queries';
import { SEED_EXERCISES } from './seeds';
import { setCurrentUserId } from './session';
import type { SetType } from './types';
import { groupForDropSet } from './workoutHelpers';

const [bench, curls] = ['Bench Press', 'Biceps Curls'].map(
  (name) => SEED_EXERCISES.find((e) => e.name === name)!.id,
) as [string, string];

let workoutId = '';
beforeEach(async () => {
  setCurrentUserId('drop-sets');
  await Promise.all([db.workouts.clear(), db.sets.clear(), db.personal_records.clear()]);
  await db.exercises.bulkPut(SEED_EXERCISES);
  workoutId = (await startWorkout('strength')).id;
});

async function log(exercise_id: string, weight_kg: number, reps: number, set_type: SetType = 'normal') {
  const group_id = set_type === 'dropset' ? await groupForDropSet(workoutId, exercise_id) : null;
  return addSet({ workout_id: workoutId, exercise_id, weight_kg, bodyweight_kg: null, reps, hold_seconds: null, set_type, group_id });
}
const groups = async (exerciseId: string) => {
  const sets = await db.sets.where('workout_id').equals(workoutId).sortBy('set_number');
  return sets.filter((s) => s.exercise_id === exerciseId).map((s) => s.group_id);
};

describe('groupForDropSet', () => {
  it('δένει το drop set με το σετ που προηγήθηκε, ποτέ με άλλη άσκηση', async () => {
    await log(bench, 100, 1);
    await log(bench, 85, 4, 'dropset');
    await log(curls, 30, 1);
    await log(curls, 22, 8, 'dropset');
    await log(curls, 16, 6, 'dropset');
    const [heavy, drop] = await groups(bench);
    expect(heavy).toBeTruthy();
    expect(drop).toBe(heavy);
    const inCurls = await groups(curls);
    expect(new Set(inCurls).size).toBe(1);
    expect(inCurls[0]).not.toBe(heavy);
  });

  it('ένα κανονικό σετ στη μέση ξεκινά νέα ομάδα', async () => {
    await log(bench, 100, 1);
    await log(bench, 85, 4, 'dropset');
    await log(bench, 100, 1);
    await log(bench, 85, 3, 'dropset');
    const [a, b, c, d] = await groups(bench);
    expect([a, c]).toEqual([b, d]);
    expect(a).not.toBe(c);
  });

  it('σετ που αλλάζει τύπο εκ των υστέρων δένεται με το δικό του προηγούμενο', async () => {
    await log(bench, 100, 1);
    const changed = await log(bench, 85, 4);
    await log(bench, 60, 10);
    const group = await groupForDropSet(workoutId, bench, changed.set_number);
    expect(await groups(bench)).toEqual([group, null, null]);
  });

  it('πρώτο σετ της άσκησης: δική του ομάδα', async () => {
    expect(await groupForDropSet(workoutId, bench)).toBeTruthy();
  });
});
