import { beforeEach, describe, expect, it } from 'vitest';
import { totalPoints } from '../ascent';
import { getAscent } from './ascent';
import { achieveStep, addSet, endWorkout, localDay, softDeleteWorkout, startWorkout, undoStep } from './queries';
import { db } from './schema';
import { SEED_EXERCISES, SEED_SKILLS, SEED_SKILL_STEPS } from './seeds';
import { setCurrentUserId } from './session';

const bench = SEED_EXERCISES.find((e) => e.name === 'Bench Press')!.id;
const daysAgo = (n: number) => {
  const date = new Date();
  date.setDate(date.getDate() - n);
  return localDay(date);
};

async function workout(day: string, kilos: number[]) {
  const w = await startWorkout('strength', day);
  for (const weight_kg of kilos) {
    await addSet({ workout_id: w.id, exercise_id: bench, weight_kg, bodyweight_kg: null, reps: 5, hold_seconds: null });
  }
  await endWorkout(w.id);
  return w.id;
}

beforeEach(async () => {
  setCurrentUserId('ascent');
  await Promise.all(
    [db.workouts, db.sets, db.personal_records, db.user_skill_step_completions, db.user_skill_progress].map((t) => t.clear()),
  );
  await db.exercises.bulkPut(SEED_EXERCISES);
  await db.skills.bulkPut(SEED_SKILLS);
  await db.skill_steps.bulkPut(SEED_SKILL_STEPS);
});

describe('η ανάβαση από τα δεδομένα της συσκευής', () => {
  it('χωρίς τίποτα γραμμένο, 0 m', async () => {
    expect(await getAscent()).toMatchObject({ points: 0, altitudeM: 0, days: [], weekPoints: 0 });
  });

  it('κάθε μέρα δίνει τα δικά της, και όλες μαζί το υψόμετρο', async () => {
    await workout(daysAgo(20), [80, 80]);
    await workout(daysAgo(2), [90]);
    const ascent = await getAscent();
    expect(ascent.completedWorkouts).toBe(2);
    expect(ascent.totalSets).toBe(3);
    expect(ascent.prCount).toBeGreaterThan(0);
    expect(ascent.points).toBe(totalPoints(ascent));
    expect(ascent.days.map((d) => d.day)).toEqual([daysAgo(20), daysAgo(2)]);
    // Τα πρώτα σετ στη ζωή κάποιου δεν είναι ρεκόρ: 1 προπόνηση και 2 σετ.
    expect(ascent.days[0]!.points).toBe(110);
    expect(ascent.days.reduce((sum, d) => sum + d.points, 0)).toBe(ascent.points);
    expect(ascent.weekPoints).toBe(ascent.days[1]!.points);
  });

  it('τα ίδια ρεκόρ από δεύτερη συσκευή δεν ανεβάζουν το υψόμετρο', async () => {
    await workout(daysAgo(20), [80]);
    await workout(daysAgo(2), [90]);
    const alone = await getAscent();
    const records = await db.personal_records.toArray();
    await db.personal_records.bulkAdd(records.map((r) => ({ ...r, id: crypto.randomUUID() })));
    expect(await getAscent()).toEqual(alone);
  });

  it('η ανοιχτή προπόνηση μετρά όταν τελειώσει, και η σβησμένη παύει να μετρά', async () => {
    const id = await workout(daysAgo(1), [80]);
    await startWorkout('strength');
    expect((await getAscent()).points).toBe(105);
    await softDeleteWorkout(id);
    expect((await getAscent()).points).toBe(0);
  });

  it('ένα σκαλί που χάθηκε και ξανακερδήθηκε μετρά μία φορά', async () => {
    const [step] = SEED_SKILL_STEPS.filter((s) => s.skill_id === SEED_SKILLS[1]!.id);
    await achieveStep(step!.skill_id, step!.id, step!.target_value);
    await undoStep(step!.skill_id, step!.id);
    await achieveStep(step!.skill_id, step!.id, step!.target_value);
    const ascent = await getAscent();
    expect(ascent.masteredSteps).toBe(1);
    expect(ascent.days.reduce((sum, d) => sum + d.points, 0)).toBe(40);
  });
});
