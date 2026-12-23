import { beforeEach, describe, expect, it } from 'vitest';
import {
  achieveStep,
  addSet,
  createExercise,
  endWorkout,
  getSkillProgress,
  getStepCompletions,
  localDay,
  startWorkout,
} from './queries';
import { db } from './schema';
import { SEED_EXERCISES, SEED_SKILLS, SEED_SKILL_STEPS } from './seeds';
import { setCurrentUserId } from './session';
import { acceptEvidence, declineEvidence, getStepEvidence, undoEvidence } from './stepEvidence';

const skill = (name: string) => SEED_SKILLS.find((s) => s.name === name)!;
const stepsOf = (name: string) => SEED_SKILL_STEPS.filter((s) => s.skill_id === skill(name).id);
const exercise = (name: string) => SEED_EXERCISES.find((e) => e.name === name)!.id;
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDay(d);
};

interface Logged {
  reps?: number;
  hold?: number;
  kg?: number;
  set_type?: string;
}

async function log(day: string, exerciseId: string, ...sets: Logged[]) {
  const w = await startWorkout('strength', day);
  for (const { reps = null, hold = null, kg = null, set_type = 'normal' } of sets) {
    await addSet({
      workout_id: w.id,
      exercise_id: exerciseId,
      weight_kg: kg,
      bodyweight_kg: null,
      reps,
      hold_seconds: hold,
      set_type,
    });
  }
  await endWorkout(w.id);
  return w.id;
}

let n = 0;
beforeEach(async () => {
  setCurrentUserId(`evidence-${(n += 1)}`);
  await Promise.all(
    [db.workouts, db.sets, db.exercises, db.app_settings, db.user_skill_step_completions, db.user_skill_progress].map(
      (table) => table.clear(),
    ),
  );
  await db.exercises.bulkPut(SEED_EXERCISES);
  await db.skills.bulkPut(SEED_SKILLS);
  await db.skill_steps.bulkPut(SEED_SKILL_STEPS);
  await db.app_settings.add({ id: `s-${n}`, user_id: `evidence-${n}`, updated_at: '' } as never);
});

describe('σκαλιά που δείχνουν τα σετ', () => {
  it('το πιο ψηλό που έγινε, με όσα είναι από κάτω, από την πρώτη φορά', async () => {
    await log(daysAgo(40), exercise('Pull-ups'), { reps: 12 });
    const first = await log(daysAgo(30), exercise('Muscle-up'), { reps: 2 });
    await log(daysAgo(3), exercise('Muscle-up'), { reps: 4, kg: 2.5 });
    const [found, ...rest] = await getStepEvidence();
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ value: 2, addedKg: null, exercise: 'Muscle-up', workoutId: first });
    expect(found!.step.name).toBe('Strict bar muscle-up x1');
    expect(found!.steps.map((s) => s.step_number)).toEqual([1, 2, 3, 4, 5]);
  });

  it('ό,τι δεν το λέει καθαρά το όνομα της άσκησης δεν ρωτιέται', async () => {
    await log(daysAgo(5), exercise('Front Lever'), { hold: 30 });
    await log(daysAgo(4), exercise('Dips'), { reps: 20 });
    expect(await getStepEvidence()).toEqual([]);
  });

  it('κάτω από τον στόχο, ζέσταμα και αρνητικά δεν μετράνε', async () => {
    await log(daysAgo(9), exercise('Pull-ups'), { reps: 9 });
    await log(daysAgo(8), exercise('Pull-ups'), { reps: 12, set_type: 'warmup' });
    await log(daysAgo(7), exercise('Muscle-up'), { reps: 3, set_type: 'negative' });
    expect(await getStepEvidence()).toEqual([]);
  });

  it('το βάρος που λέει το σκαλί πρέπει να υπάρχει στο σετ', async () => {
    await log(daysAgo(9), exercise('Weighted Pull-ups'), { reps: 5, kg: 27.5 });
    const oneArm = async () =>
      (await getStepEvidence()).find((e) => e.skill.name === 'One Arm Chin-up')?.step.step_number;
    expect(await oneArm()).toBeUndefined();
    await log(daysAgo(2), exercise('Weighted Pull-ups'), { reps: 5, kg: 30 });
    expect(await oneArm()).toBe(2);
  });

  it('δική του άσκηση με το όνομα του σκαλιού, όπως κι αν γράφτηκε', async () => {
    const tuck = await createExercise({ name: 'tuck planche', category: 'push' });
    await log(daysAgo(2), tuck.id, { hold: 14 });
    const [found] = await getStepEvidence();
    expect(found!.step.name).toBe('Tuck Planche');
    expect(found!.steps.map((s) => s.step_number)).toEqual([1, 2]);
  });

  it('η ανοιχτή προπόνηση δεν ρωτά ακόμα', async () => {
    const w = await startWorkout('strength');
    await addSet({ workout_id: w.id, exercise_id: exercise('Muscle-up'), weight_kg: null, bodyweight_kg: null, reps: 1, hold_seconds: null });
    expect(await getStepEvidence()).toEqual([]);
    await endWorkout(w.id);
    expect(await getStepEvidence()).toHaveLength(1);
  });
});

describe('η απάντηση', () => {
  const muscleUp = stepsOf('Muscle Up');

  it('«ναι» ανεβάζει ως εκεί, με την ημερομηνία που έγινε, και γυρίζει πίσω', async () => {
    const id = await log(daysAgo(30), exercise('Muscle-up'), { reps: 2 });
    const [found] = await getStepEvidence();
    await acceptEvidence(found!);
    const done = await getStepCompletions(muscleUp.map((s) => s.id));
    expect(done.size).toBe(5);
    const top = done.get(muscleUp[4]!.id)!;
    expect(top).toMatchObject({ achieved_value: 2, workout_id: id });
    expect(localDay(new Date(top.achieved_at))).toBe(daysAgo(30));
    expect((await getSkillProgress(skill('Muscle Up').id))?.status).toBe('mastered');
    expect(await getStepEvidence()).toEqual([]);

    await undoEvidence(found!);
    expect((await getStepCompletions(muscleUp.map((s) => s.id))).size).toBe(0);
    expect(await getSkillProgress(skill('Muscle Up').id)).toMatchObject({
      status: 'in_progress',
      current_step_id: muscleUp[0]!.id,
    });
    expect(await getStepEvidence()).toHaveLength(1);
  });

  it('όσα είχε ήδη σημειώσει μένουν όπως ήταν', async () => {
    await achieveStep(skill('Muscle Up').id, muscleUp[0]!.id, 14);
    await log(daysAgo(30), exercise('Muscle-up'), { reps: 1 });
    const [found] = await getStepEvidence();
    expect(found!.steps.map((s) => s.step_number)).toEqual([2, 3, 4, 5]);
    await acceptEvidence(found!);
    const done = await getStepCompletions(muscleUp.map((s) => s.id));
    expect(done.get(muscleUp[0]!.id)!.achieved_value).toBe(14);
  });

  it('«όχι ακόμα» δεν ξαναρωτά για το ίδιο σκαλί, μόνο για όποιο άλλο φαίνεται', async () => {
    await log(daysAgo(40), exercise('Pull-ups'), { reps: 12 });
    await log(daysAgo(30), exercise('Muscle-up'), { reps: 1 });
    await declineEvidence((await getStepEvidence())[0]!);
    const [found, ...rest] = await getStepEvidence();
    expect(rest).toEqual([]);
    expect(found!.step.name).toBe('Strict pull-up x10');
    await declineEvidence(found!);
    expect(await getStepEvidence()).toEqual([]);
  });
});
