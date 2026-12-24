import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- script χωρίς τύπους
import { demoNow, demoRows } from '../../../scripts/lib/demoData.mjs';
import { freshDevice, login, signup, startCloud } from '../../test/devices';
import { exportProfile, importAll, previewImport } from './backup';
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
  endWorkout,
  saveBodyMetric,
  startWorkout,
  updateSettings,
  USER_DATA_TABLES,
} from './queries';
import { createGoal } from './goals';
import { SHAPES } from './rowShape';
import { createScheduledSession } from './scheduledSessions';
import { db } from './schema';
import { getCurrentUserId } from './session';
import { addTrackerEntry, createTracker } from './trackers';

vi.mock('../../../scripts/lib/app.mjs', () => ({ USER_ID: 'demo-user' }));

const cloud = startCloud();
const AT = '2026-12-01T10:00:00.000Z';

const backup = (data: Record<string, unknown[]>, version = 3) =>
  JSON.stringify({ format: 'anabasis-backup', version, data });
const row = (fields: Record<string, unknown>) => ({
  user_id: 'someone',
  created_at: AT,
  updated_at: AT,
  deleted_at: null,
  ...fields,
});

/** Λίγο από όλα, γραμμένα από την ίδια την εφαρμογή. */
async function useEverything(): Promise<void> {
  const exercise = await createExercise({ name: 'Ring row' });
  const workout = await startWorkout('strength');
  await addSet({
    workout_id: workout.id,
    exercise_id: exercise.id,
    weight_kg: 20,
    bodyweight_kg: 74,
    reps: 5,
    hold_seconds: null,
  });
  await endWorkout(workout.id);
  const skill = await createSkill({ name: 'Lever' });
  const step = await addSkillStep(skill.id, { name: 'Tuck', target_value: 10 });
  await achieveStep(skill.id, step.id, 12);
  const program = await createProgram('Βασικά');
  const day = await createProgramDay(program.id, 'Πάνω');
  await addProgramExercise(program.id, { exercise_id: exercise.id, program_day_id: day.id });
  await createActivity({ label: 'Παρκούρ' });
  await saveBodyMetric('2026-12-01', { weight_kg: 74 });
  await createGoal({ metric: 'sessions', target: 3, period: 'week' });
  await createScheduledSession({ date: '2026-12-30', title: 'Πάνω' });
  const tracker = await createTracker('Σελίδες');
  await addTrackerEntry(tracker.id, 3);
  await updateSettings({ dashboard_cards: [{ key: 'goals', visible: true }], reminder_days: [1] });
}

describe('αντίγραφο που έφτιαξε η εφαρμογή', () => {
  it('κάθε πίνακας έχει περιγραφή', () => {
    expect(Object.keys(SHAPES).sort()).toEqual(Object.keys(USER_DATA_TABLES()).sort());
  });

  it('μπαίνει ολόκληρο, με γραμμές σε κάθε πίνακα', async () => {
    await useEverything();
    const json = await exportProfile();
    const { data } = JSON.parse(json) as { data: Record<string, unknown[]> };
    expect(Object.entries(data).filter(([, rows]) => rows.length === 0)).toEqual([]);

    await freshDevice();
    const total = Object.values(data).flat().length;
    const preview = await previewImport(json);
    expect(preview).toMatchObject({ ok: true, broken: 0 });
    expect(preview.add + preview.update + preview.skip).toBe(total);
    expect(await importAll(json)).toMatchObject({ ok: true, broken: 0 });
    expect(await db.workouts.count()).toBe(1);
  });

  it('δέκα εβδομάδες του demo μπαίνουν χωρίς να λείψει γραμμή', async () => {
    const rows = demoRows(demoNow(new Date(AT))) as Record<string, unknown[]>;
    expect(await importAll(backup(rows))).toMatchObject({ ok: true, broken: 0, skipped: 0 });
    expect(await db.workouts.count()).toBe(rows.workouts!.length);
    expect(await db.sets.count()).toBe(rows.sets!.length);
  });

  it('παλιό αντίγραφο χωρίς τα νεότερα πεδία παίρνει τις τιμές του schema', async () => {
    const old = backup(
      {
        exercises: [row({ id: 'ex', name: 'Dip' })],
        workouts: [row({ id: 'w', started_at: AT, ended_at: AT })],
        sets: [row({ id: 's', workout_id: 'w', exercise_id: 'ex', set_number: 1, reps: 5 })],
        goals: [row({ id: 'g', metric: 'sessions', target: 3, period: 'week' })],
      },
      1,
    );
    expect(await importAll(old)).toMatchObject({ ok: true, broken: 0 });
    expect(await db.exercises.get('ex')).toMatchObject({ equipment: [] });
    expect(await db.workouts.get('w')).toMatchObject({ activity_kind: 'strength' });
    expect(await db.sets.get('s')).toMatchObject({ set_type: 'normal', rest_pause_reps: [] });
    expect(await db.goals.get('g')).toMatchObject({ period_anchor: 'rolling' });
  });
});

const BROKEN: [string, string, Record<string, unknown>][] = [
  ['άσκηση χωρίς όνομα', 'exercises', { id: 'x' }],
  ['τίτλος προπόνησης που δεν είναι κείμενο', 'workouts', { id: 'x', started_at: AT, workout_type: { a: 1 } }],
  ['όνομα χρήστη που δεν είναι κείμενο', 'users', { id: 'x', display_name: { a: 1 } }],
  ['κάρτες αρχικής που δεν είναι λίστα', 'app_settings', { id: 'x', dashboard_cards: 5 }],
  ['διάθεση έξω από την κλίμακα', 'workouts', { id: 'x', started_at: AT, feel: 9 }],
  ['άγνωστη περίοδος στόχου', 'goals', { id: 'x', metric: 'sessions', target: 3, period: 'zz' }],
  ['ημερομηνία που δεν διαβάζεται', 'workouts', { id: 'x', started_at: 'χθες' }],
  ['id που είναι αριθμός', 'exercises', { id: 7, name: 'Dip' }],
  ['κενό id', 'exercises', { id: '', name: 'Dip' }],
  ['χωρίς id', 'goals', { metric: 'sessions', target: 3, period: 'week' }],
];

describe('γραμμή που θα έσπαγε τις σελίδες', () => {
  it.each(BROKEN)('%s: μένει έξω, και το λέει πριν την εισαγωγή', async (_, table, fields) => {
    const me = getCurrentUserId();
    const before = await db.table(table).toArray();
    const file = backup({ [table]: [row(fields)], programs: [row({ id: 'p', name: 'Βασικά' })] });

    expect(await previewImport(file)).toMatchObject({ ok: true, add: 1, broken: 1 });
    expect(await importAll(file)).toMatchObject({ ok: true, broken: 1 });

    expect(await db.table(table).toArray()).toEqual(before);
    expect(await db.programs.get('p')).toMatchObject({ user_id: me, name: 'Βασικά' });
  });

  it('ό,τι δεν είναι καν γραμμή μένει έξω', async () => {
    const file = backup({ exercises: [null, 5, 'x', [], row({ id: 'ok', name: 'Dip' })] });
    expect(await importAll(file)).toMatchObject({ ok: true, broken: 4 });
    expect(await db.exercises.get('ok')).toBeTruthy();
  });

  it('δεν περνά ούτε με το sync, και τα υπόλοιπα φτάνουν', async () => {
    const { id } = await signup('me@example.com');
    cloud.server.seed(id, 'exercises', { ...row({ id: 'bad' }), id: 'bad', user_id: id });
    cloud.server.seed(id, 'exercises', { ...row({ name: 'Dip' }), id: 'good', user_id: id });
    await freshDevice();
    await login('me@example.com');
    expect(await db.exercises.get('bad')).toBeUndefined();
    expect(await db.exercises.get('good')).toMatchObject({ name: 'Dip' });
  });

  it('η διαγραφή της ισχύει όπου υπάρχει ήδη', async () => {
    const { id } = await signup('me@example.com');
    const at = new Date().toISOString();
    cloud.server.seed(id, 'exercises', { ...row({ name: 'Dip' }), id: 'ex', user_id: id });
    await login('me@example.com');
    expect(await db.exercises.get('ex')).toMatchObject({ deleted_at: null });
    cloud.server.seed(id, 'exercises', { id: 'ex', user_id: id, updated_at: at, deleted_at: at });
    await login('me@example.com');
    expect(await db.exercises.get('ex')).toMatchObject({ name: 'Dip', deleted_at: at });
  });
});
