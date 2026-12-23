import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './index';
import { SEED_EXERCISES } from './seeds';
import { getWeeklyVolumeSeries } from './analyticsQueries';
import { getGoalProgress, createGoal } from './goals';
import {
  addSet,
  endWorkout,
  getBodyweightLoads,
  getExerciseProgress,
  getVolumeTrend,
  getWorkoutDetail,
  listWorkoutSummaries,
  localDay,
  saveBodyMetric,
  startWorkout,
} from './queries';
import { setCurrentUserId } from './session';

/**
 * Έλξεις με ζώνη: 45 kg στη ζώνη και 82 kg σώμα. Τα σετ που έρχονται από άλλη εφαρμογή ή
 * γράφτηκαν πριν από την πρώτη ζύγιση δεν ξέρουν το σωματικό βάρος.
 */
const pullUp = SEED_EXERCISES.find((e) => e.name === 'Weighted Pull-ups')!;
const bench = SEED_EXERCISES.find((e) => e.name === 'Bench Press')!;

const daysAgo = (days: number) => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date;
};

async function session(days: number, added: number | null, body: number | null, exercise = pullUp) {
  const workout = await startWorkout('strength');
  await addSet({
    workout_id: workout.id,
    exercise_id: exercise.id,
    weight_kg: added,
    bodyweight_kg: body,
    reps: 2,
    hold_seconds: null,
  });
  await endWorkout(workout.id);
  const at = daysAgo(days).toISOString();
  await db.workouts.update(workout.id, { started_at: at, ended_at: at });
  // Το addSet συμπληρώνει μόνο του το βάρος όπου το ξέρει· εδώ θέλουμε ακριβώς ό,τι δώσαμε.
  await db.sets.where('workout_id').equals(workout.id).modify({ bodyweight_kg: body });
  return workout.id;
}

let profile = 0;
beforeEach(async () => {
  setCurrentUserId(`bodyweight-load-${++profile}`);
  await db.exercises.bulkPut(SEED_EXERCISES);
});

describe('στόχος βάρους σε άσκηση σωματικού βάρους', () => {
  const goalFor = (target: number, load_mode?: 'added' | 'total') =>
    createGoal({ metric: 'top_weight', target, period: 'all', exercise_id: pullUp.id, load_mode });

  it('τα «70 kg στις έλξεις» είναι τα κιλά στη ζώνη, όχι το σώμα', async () => {
    await session(200, 50, null);
    await session(3, 45, 82);

    const progress = await getGoalProgress(await goalFor(70));
    expect(progress.current).toBe(50);
    expect(progress.ratio).toBeCloseTo(50 / 70);
  });

  it('το συνολικό φορτίο μετράει και το σώμα, όταν το ζητήσεις', async () => {
    await session(3, 45, 82);
    expect((await getGoalProgress(await goalFor(130, 'total'))).current).toBe(127);
  });

  it('το συνολικό φορτίο βρίσκει το σωματικό βάρος στις μετρήσεις', async () => {
    await saveBodyMetric(localDay(daysAgo(20)), { weight_kg: 80 });
    await session(3, 45, null);
    expect((await getGoalProgress(await goalFor(130, 'total'))).current).toBe(125);
  });
});

describe('γράφημα άσκησης', () => {
  it('όλες οι μέρες μετράνε με το ίδιο μέτρο: άγνωστο σώμα → μόνο πρόσθετο', async () => {
    await session(200, 35, null);
    await session(3, 45, 82);

    const points = await getExerciseProgress(pullUp.id, 365);
    expect(points.map((p) => p.topWeight)).toEqual([35, 45]);
    expect(points.every((p) => p.addedOnly)).toBe(true);
    // Στο κοντινό διάστημα το σώμα είναι γνωστό παντού.
    const recent = await getExerciseProgress(pullUp.id, 30);
    expect(recent.map((p) => [p.topWeight, p.topAdded, p.addedOnly])).toEqual([[127, 45, undefined]]);
  });

  it('μία ζύγιση στην αρχή του ιστορικού φτάνει για συνολικό φορτίο παντού', async () => {
    await saveBodyMetric(localDay(daysAgo(210)), { weight_kg: 80 });
    await session(200, 35, null);
    await session(3, 45, 82);
    const points = await getExerciseProgress(pullUp.id, 365);
    expect(points.map((p) => p.topWeight)).toEqual([115, 127]);
  });

  it('άσκηση με μπάρα δεν επηρεάζεται', async () => {
    await session(3, 100, null, bench);
    const [point] = await getExerciseProgress(bench.id, 365);
    expect(point!.topWeight).toBe(100);
    expect(point!.addedOnly).toBeUndefined();
  });
});

describe('όγκος και σελίδα «Σώμα»', () => {
  it('ο ίδιος όγκος παντού, και όταν το σετ δεν έχει δικό του σωματικό βάρος', async () => {
    await saveBodyMetric(localDay(daysAgo(20)), { weight_kg: 80 });
    const id = await session(0, 20, null);

    const expected = (80 + 20) * 2;
    expect((await getWorkoutDetail(id))!.exercises[0]!.volume).toBe(expected);
    expect((await listWorkoutSummaries()).find((s) => s.workout.id === id)!.volume).toBe(expected);
    expect((await getVolumeTrend(7)).reduce((sum, day) => sum + day.volume, 0)).toBe(expected);
    expect((await getWeeklyVolumeSeries(1)).reduce((sum, week) => sum + week.volume, 0)).toBe(expected);
    const goal = await createGoal({ metric: 'volume_kg', target: 1000, period: 'week' });
    expect((await getGoalProgress(goal)).current).toBe(expected);
  });

  it('το τελευταίο φορτίο είναι πάντα σώμα + πρόσθετο', async () => {
    await saveBodyMetric(localDay(daysAgo(20)), { weight_kg: 80 });
    await session(3, 20, null);
    expect((await getBodyweightLoads(5))[0]).toMatchObject({ exerciseId: pullUp.id, loadKg: 100 });
  });
});
