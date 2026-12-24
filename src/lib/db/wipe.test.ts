import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './schema';
import { setCurrentUserId } from './session';
import {
  achieveStep,
  addProgramExercise,
  addSet,
  addSkillStep,
  createActivity,
  createExercise,
  createProgram,
  createProgramDay,
  createSkill,
  getCurrentProfileDataCounts,
  getProfileStats,
  importBodyMetrics,
  listActivities,
  startWorkout,
} from './queries';
import { createGoal } from './goals';
import { addTrackerEntry, createTracker } from './trackers';
import { createScheduledSession } from './scheduledSessions';
import { deleteCurrentProfileData, forgetBody } from './wipe';
import type { Activity, AppSettings } from './types';

/**
 * «Διαγραφή όλων των δεδομένων» για ΕΝΑ προφίλ: φεύγει ό,τι κατέγραψε ο
 * χρήστης, μένουν τα builtin rows, το προφίλ και τα δεδομένα των άλλων
 * προφίλ της ίδιας συσκευής.
 */
const A = 'wipe-test-a';
const B = 'wipe-test-b';

beforeEach(async () => {
  for (const table of [
    db.workouts,
    db.sets,
    db.personal_records,
    db.exercises,
    db.programs,
    db.program_days,
    db.program_exercises,
    db.skills,
    db.skill_steps,
    db.user_skill_progress,
    db.user_skill_step_completions,
    db.activities,
    db.goals,
    db.body_metrics,
    db.custom_trackers,
    db.custom_tracker_entries,
    db.scheduled_sessions,
  ]) {
    await table.clear();
  }
});

async function seedProfile(uid: string, label: string): Promise<void> {
  setCurrentUserId(uid);
  const ex = await createExercise({ name: `${label} Squat` });
  const w = await startWorkout('strength', '2026-08-15');
  await addSet({
    workout_id: w.id,
    exercise_id: ex.id,
    weight_kg: 80,
    bodyweight_kg: null,
    reps: 5,
    hold_seconds: null,
  });
  const program = await createProgram(`${label} Program`);
  const day = await createProgramDay(program.id, 'Day 1');
  await addProgramExercise(program.id, { exercise_id: ex.id, program_day_id: day.id });
  const skill = await createSkill({ name: `${label} Skill` });
  const step = await addSkillStep(skill.id, { name: 'Step 1', target_value: 10 });
  await achieveStep(skill.id, step.id, 10);
  await createActivity({ label: `${label} Sport` });
  await createGoal({ metric: 'sessions', target: 3, period: 'week' });
  await importBodyMetrics([{ date: '2026-08-15', patch: { calories_in: 2200 } }]);
  const tracker = await createTracker(`${label} Tracker`);
  await addTrackerEntry(tracker.id, 1);
  await createScheduledSession({
    date: '2026-08-16',
    title: `${label} Planned`,
    activity_kind: 'strength',
  });
}

async function addBuiltinActivity(): Promise<Activity> {
  const t = new Date().toISOString();
  const a: Activity = {
    id: 'wipe-builtin-activity',
    user_id: null,
    key: 'strength',
    label: 'Strength',
    icon: '▲',
    dot_class: 'bg-zinc-400',
    uses_sets: true,
    tracks_distance: false,
    is_builtin: true,
    is_archived: false,
    display_order: 0,
    created_at: t,
    updated_at: t,
  };
  await db.activities.add(a);
  return a;
}

describe('deleteCurrentProfileData', () => {
  it('σβήνει όλα τα δεδομένα του ενεργού προφίλ και αφήνει builtin + άλλα προφίλ', async () => {
    await addBuiltinActivity();
    await seedProfile(A, 'Alpha');
    await seedProfile(B, 'Beta');

    setCurrentUserId(A);
    expect(await getCurrentProfileDataCounts()).toMatchObject({
      workouts: 1,
      sets: 1,
      scheduled: 1,
    });
    expect((await getProfileStats(A)).scheduled).toBe(1);

    const res = await deleteCurrentProfileData();
    expect(res.counts.workouts).toBe(1);
    expect(res.counts.sets).toBe(1);
    expect(res.counts.body_metrics).toBe(1);
    expect(res.counts.scheduled_sessions).toBe(1);

    expect(await getCurrentProfileDataCounts()).toEqual({
      workouts: 0,
      sets: 0,
      prs: 0,
      steps: 0,
      scheduled: 0,
    });
    expect((await getProfileStats(A)).scheduled).toBe(0);
    // Τα δικά του custom activities έφυγαν· το builtin μένει.
    expect((await listActivities()).map((a) => a.label)).not.toContain('Alpha Sport');

    // Skills/steps/progress/completions/body: tombstones, όχι hard delete.
    const mySkills = await db.skills.where('user_id').equals(A).toArray();
    expect(mySkills.length).toBeGreaterThan(0);
    expect(mySkills.every((x) => x.deleted_at != null)).toBe(true);
    const mySkillIds = new Set(mySkills.map((x) => x.id));
    const mySteps = (await db.skill_steps.toArray()).filter((x) =>
      mySkillIds.has(x.skill_id),
    );
    expect(mySteps.length).toBeGreaterThan(0);
    expect(mySteps.every((x) => x.deleted_at != null)).toBe(true);
    expect(
      (await db.user_skill_progress.where('user_id').equals(A).toArray()).every(
        (x) => x.deleted_at != null,
      ),
    ).toBe(true);
    expect(
      (await db.user_skill_step_completions.where('user_id').equals(A).toArray()).every(
        (x) => x.deleted_at != null,
      ),
    ).toBe(true);
    expect(
      (await db.body_metrics.where('user_id').equals(A).toArray()).every(
        (x) => x.deleted_at != null,
      ),
    ).toBe(true);
    const myPrs = await db.personal_records.where('user_id').equals(A).toArray();
    expect(myPrs.length).toBeGreaterThan(0);
    expect(myPrs.every((x) => x.deleted_at != null)).toBe(true);
    const myPlanned = await db.scheduled_sessions.where('user_id').equals(A).toArray();
    expect(myPlanned.length).toBeGreaterThan(0);
    expect(myPlanned.every((x) => x.deleted_at != null)).toBe(true);

    // Builtin row επιβιώνει.
    expect((await db.activities.get('wipe-builtin-activity'))?.deleted_at).toBeFalsy();

    // Το άλλο προφίλ παραμένει ανέγγιχτο.
    setCurrentUserId(B);
    expect(await getCurrentProfileDataCounts()).toMatchObject({
      workouts: 1,
      sets: 1,
      scheduled: 1,
    });
    expect((await listActivities()).map((a) => a.label)).toContain('Beta Sport');
  });

  it('είναι idempotent — δεύτερη κλήση δεν σβήνει τίποτα επιπλέον', async () => {
    await seedProfile(A, 'Alpha');
    setCurrentUserId(A);

    await deleteCurrentProfileData();
    const second = await deleteCurrentProfileData();
    expect(second.counts).toEqual({});
    expect(await getCurrentProfileDataCounts()).toMatchObject({ workouts: 0, sets: 0 });
  });
});

describe('forgetBody', () => {
  /** Έλξεις με 20 κιλά, με σώμα 80: δίνουν και ρεκόρ συνολικού φορτίου. */
  async function weighIn(user: string) {
    setCurrentUserId(user);
    await db.app_settings.put({
      id: `s-${user}`,
      user_id: user,
      body_consent_at: '2026-12-24T10:00:00.000Z',
    } as AppSettings);
    await importBodyMetrics([{ date: '2026-12-01', patch: { weight_kg: 80, waist_cm: 82 } }]);
    const pull = await createExercise({ name: `Pull-ups ${user}`, is_bodyweight: true });
    const w = await startWorkout('strength', '2026-12-02');
    await addSet({
      workout_id: w.id,
      exercise_id: pull.id,
      weight_kg: 20,
      bodyweight_kg: 80,
      reps: 3,
      hold_seconds: null,
    });
    return w.id;
  }
  const records = (user: string) => db.personal_records.where('user_id').equals(user).toArray();

  it('δεν μένει πουθενά πόσο ζύγιζε, και η προπόνηση μένει', async () => {
    const other = await weighIn(B);
    const mine = await weighIn(A);
    expect((await records(A)).some((r) => r.bodyweight_kg === 80)).toBe(true);

    await forgetBody();

    const [metric] = await db.body_metrics.where('user_id').equals(A).toArray();
    expect(metric).toMatchObject({ date: '2026-12-01', weight_kg: null, waist_cm: null });
    expect(metric!.deleted_at).toBeTruthy();
    const [set] = await db.sets.where('workout_id').equals(mine).toArray();
    expect(set).toMatchObject({ weight_kg: 20, reps: 3, bodyweight_kg: null });
    expect(set!.deleted_at).toBeFalsy();

    const all = await records(A);
    expect(all.every((r) => r.bodyweight_kg == null)).toBe(true);
    // Το 100 = 80 + 20 θα έλεγε το βάρος ακόμα και σε σβησμένη γραμμή.
    expect(all.filter((r) => r.value >= 100).map((r) => [r.type, r.value, r.deleted_at])).toEqual([]);
    expect(all.some((r) => r.deleted_at == null && r.type === 'max_weight')).toBe(true);
    expect((await db.app_settings.get(`s-${A}`))?.body_consent_at).toBeNull();

    // Ο άλλος λογαριασμός της συσκευής κρατά τα δικά του.
    expect((await db.sets.where('workout_id').equals(other).toArray())[0]!.bodyweight_kg).toBe(80);
    expect((await records(B)).some((r) => r.bodyweight_kg === 80)).toBe(true);
    expect((await db.app_settings.get(`s-${B}`))?.body_consent_at).toBeTruthy();
  });
});
