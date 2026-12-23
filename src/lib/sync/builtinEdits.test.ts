/**
 * Οι έτοιμες ασκήσεις, σκάλες και δραστηριότητες υπάρχουν σε κάθε συσκευή από μόνες
 * τους. Ό,τι αλλάζει σε αυτές ο χρήστης όμως είναι δικό του: πρέπει να το βρίσκει
 * σε κάθε συσκευή, και να μην το βρίσκει κανείς άλλος.
 */
import { describe, expect, it } from 'vitest';
import { exportProfile, importAll } from '../db/backup';
import { bootstrapDB } from '../db/bootstrap';
import { db } from '../db/schema';
import { SEED_ACTIVITIES, SEED_EXERCISES, SEED_SKILLS, SEED_SKILL_STEPS } from '../db/seeds';
import {
  addSkillStep,
  deleteExercise,
  getSkillWithSteps,
  listActivities,
  removeSkillStep,
  reorderActivities,
  setExerciseArchived,
  setSkillArchived,
  updateActivity,
  updateExercise,
  updateSkillStep,
} from '../db/queries';
import { deleteCurrentProfileData } from '../db/wipe';
import { logout } from '../api/auth';
import { freshDevice, login, parkDevice, signup, startCloud } from '../../test/devices';
import { syncNow } from './index';

const cloud = startCloud();

const exercise = (name: string) => SEED_EXERCISES.find((e) => e.name === name)!;
const bench = exercise('Bench Press');
const dips = exercise('Dips');
const ladder = SEED_SKILLS.find((s) => s.name === 'Front Lever')!;
const flag = SEED_SKILLS.find((s) => s.name === 'Human Flag')!;
const steps = SEED_SKILL_STEPS.filter((s) => s.skill_id === ladder.id);
const run = SEED_ACTIVITIES.find((a) => a.key === 'run')!;
const swim = SEED_ACTIVITIES.find((a) => a.key === 'swim')!;

const BUILTIN_TABLES = ['exercises', 'skills', 'skill_steps', 'activities'] as const;

const stepNames = async () =>
  (await getSkillWithSteps(ladder.id))!.steps.map((s) => `${s.step_number}. ${s.name}`);

/** Λίγο από όλα: άσκηση, σκάλα, skill, δραστηριότητα. */
async function editEverything(): Promise<void> {
  await updateExercise(bench.id, { name: 'Πάγκος', notes: 'λαβή 81 cm' });
  await setExerciseArchived(dips.id, true);
  await addSkillStep(ladder.id, { name: 'Με γιλέκο', target_value: 5 });
  await updateSkillStep(steps[0]!.id, { name: 'Tuck (δικό μου)', target_value: 25 });
  await removeSkillStep(steps[1]!.id);
  await setSkillArchived(flag.id, true);
  await updateActivity(run.id, { label: 'Βουνό' });
  await updateActivity(swim.id, { is_archived: true });
}

const LADDER_AFTER = [
  '1. Tuck (δικό μου)',
  ...steps.slice(2).map((s, i) => `${i + 2}. ${s.name}`),
  `${steps.length}. Με γιλέκο`,
];

async function expectEverythingEdited(): Promise<void> {
  expect(await db.exercises.get(bench.id)).toMatchObject({
    name: 'Πάγκος',
    notes: 'λαβή 81 cm',
    user_id: null,
  });
  expect((await db.exercises.get(dips.id))!.is_archived).toBe(true);
  expect(await stepNames()).toEqual(LADDER_AFTER);
  expect((await db.skills.get(flag.id))!.is_archived).toBe(true);
  expect((await db.activities.get(run.id))!.label).toBe('Βουνό');
  expect((await listActivities()).map((a) => a.key)).not.toContain('swim');
}

/** Η βιβλιοθήκη όπως σε καινούργια συσκευή: ούτε αλλαγές, ούτε ξένα σκαλιά, ούτε κενά. */
async function expectAsNew(): Promise<void> {
  const seeds = {
    exercises: SEED_EXERCISES,
    skills: SEED_SKILLS,
    skill_steps: SEED_SKILL_STEPS,
    activities: SEED_ACTIVITIES,
  };
  const content = (rows: object[]) =>
    rows
      .map((row) => ({ deleted_at: null, ...row, created_at: null, updated_at: null }))
      .sort((a, b) => String((a as { id?: string }).id).localeCompare((b as { id?: string }).id!));
  for (const name of BUILTIN_TABLES) {
    expect(content(await db.table(name).toArray()), name).toEqual(content(seeds[name]));
  }
}

describe('ό,τι αλλάζω στα έτοιμα είναι σε όλες μου τις συσκευές', () => {
  it('φτάνει και σε συσκευή που στήθηκε μετά την αλλαγή', async () => {
    await signup('a@example.com');
    await editEverything();
    await syncNow();

    await freshDevice();
    await login('a@example.com');

    await expectEverythingEdited();
    // Μένουν έτοιμα: δεν γίνονται «δικές μου» ασκήσεις που διαγράφονται.
    expect(await deleteExercise(bench.id)).toMatchObject({ deleted: false, reason: 'builtin' });
  });

  it('ισχύει η τελευταία αλλαγή, όποια συσκευή κι αν την έκανε', async () => {
    await signup('b@example.com');
    await updateExercise(bench.id, { name: 'Από το κινητό' });
    await syncNow();
    const openPhone = await parkDevice();

    await freshDevice();
    await login('b@example.com');
    await updateExercise(bench.id, { name: 'Από το laptop' });
    await syncNow();

    await openPhone();
    await syncNow();
    expect((await db.exercises.get(bench.id))!.name).toBe('Από το laptop');
  });

  it('η σειρά των δραστηριοτήτων είναι η ίδια παντού', async () => {
    await signup('c@example.com');
    const reversed = (await listActivities()).reverse();
    await reorderActivities(reversed.map((a) => a.id));
    await syncNow();

    await freshDevice();
    await login('c@example.com');
    expect((await listActivities()).map((a) => a.key)).toEqual(reversed.map((a) => a.key));
  });

  it('όσα δεν άγγιξα δεν στέλνονται ποτέ', async () => {
    const acc = await signup('d@example.com');
    await updateExercise(bench.id, { name: 'Πάγκος' });
    await syncNow();
    expect(cloud.server.all(acc.id, 'exercises').map((r) => r.id)).toEqual([bench.id]);
    for (const name of ['skills', 'skill_steps', 'activities']) {
      expect(cloud.server.all(acc.id, name), name).toHaveLength(0);
    }
  });
});

describe('ό,τι αλλάζω στα έτοιμα δεν το βρίσκει ο επόμενος', () => {
  it('η αποσύνδεση αφήνει τη βιβλιοθήκη όπως ήταν, και η επόμενη είσοδος φέρνει πίσω τα δικά μου', async () => {
    await signup('a@example.com');
    await editEverything();
    await logout();
    await expectAsNew();
    await bootstrapDB();
    await expectAsNew();

    const other = await signup('b@example.com');
    await syncNow();
    for (const name of BUILTIN_TABLES) {
      expect(cloud.server.all(other.id, name), name).toHaveLength(0);
    }
    await logout();
    await bootstrapDB();

    await login('a@example.com');
    await expectEverythingEdited();
  });

  it('ούτε όταν η σύνδεσή μου έληξε μόνη της', async () => {
    const me = await signup('a@example.com');
    await editEverything();
    await syncNow();
    cloud.server.expireSessions(me.id);
    await syncNow();

    const other = await signup('b@example.com');
    await expectAsNew();
    expect(cloud.server.all(other.id, 'exercises')).toHaveLength(0);
  });

  it('αν έληξε πριν προλάβουν να φύγουν, με περιμένουν', async () => {
    const me = await signup('a@example.com');
    await syncNow();
    cloud.server.expireSessions(me.id);
    await syncNow();
    await editEverything();

    const other = await signup('b@example.com');
    await expectAsNew();
    expect(cloud.server.all(other.id, 'exercises')).toHaveLength(0);
    await logout();
    await bootstrapDB();

    await login('a@example.com');
    await expectEverythingEdited();
    expect(cloud.server.live(me.id, 'exercises')).toHaveLength(2);
    expect(await db.users.get(me.id)).not.toHaveProperty('builtin_edits');
  });
});

describe('εγκατάσταση πριν τις 23/12/2026', () => {
  const INSTALLED = '2026-09-01T10:00:00.000Z';
  const EDITED = '2026-10-05T10:00:00.000Z';

  /** Τα έτοιμα είχαν την ώρα της εγκατάστασης, και οι αλλαγές τους δεν έφευγαν ποτέ. */
  async function oldInstall(): Promise<void> {
    for (const name of BUILTIN_TABLES) {
      await db
        .table(name)
        .toCollection()
        .modify({ created_at: INSTALLED, updated_at: INSTALLED });
    }
    await db.exercises.update(bench.id, { name: 'Πάγκος', updated_at: EDITED });
    const cursors = JSON.parse(localStorage.getItem('anabasis.sync')!) as object;
    localStorage.setItem('anabasis.sync', JSON.stringify({ ...cursors, pushSchemaVersion: 2 }));
    await bootstrapDB();
  }

  it('οι παλιές αλλαγές φεύγουν μία φορά, τα υπόλοιπα έτοιμα όχι', async () => {
    const acc = await signup('a@example.com');
    await syncNow();
    await oldInstall();
    await syncNow();
    expect(cloud.server.live(acc.id, 'exercises')).toMatchObject([
      { id: bench.id, name: 'Πάγκος' },
    ]);
    expect(cloud.server.all(acc.id, 'skill_steps')).toHaveLength(0);
  });

  it('αλλαγή παλιότερη από την εγκατάσταση φτάνει κι εδώ', async () => {
    const acc = await signup('a@example.com');
    await syncNow();
    await oldInstall();
    cloud.server.seed(acc.id, 'exercises', {
      ...dips,
      user_id: acc.id,
      name: 'Βυθίσεις',
      created_at: '2026-08-01T10:00:00.000Z',
      updated_at: '2026-08-02T10:00:00.000Z',
    });
    await syncNow();
    expect(await db.exercises.get(dips.id)).toMatchObject({ name: 'Βυθίσεις', user_id: null });
  });

  it('έτοιμη άσκηση που η παλιά έκδοση κράτησε ως δική μου ξαναγίνεται έτοιμη', async () => {
    const acc = await signup('a@example.com');
    await db.exercises.update(bench.id, {
      name: 'Πάγκος',
      user_id: acc.id,
      updated_at: new Date().toISOString(),
    });
    await bootstrapDB();
    expect(await db.exercises.get(bench.id)).toMatchObject({ name: 'Πάγκος', user_id: null });
    await syncNow();
    expect(cloud.server.live(acc.id, 'exercises')).toHaveLength(1);
  });
});

describe('αντίγραφο και διαγραφή όλων', () => {
  it('το αντίγραφο έχει και τις αλλαγές στα έτοιμα', async () => {
    await signup('old@example.com');
    await editEverything();
    const json = await exportProfile();

    await freshDevice();
    const acc = await signup('new@example.com');
    expect(await importAll(json)).toMatchObject({ ok: true });
    await expectEverythingEdited();
    await syncNow();
    expect(cloud.server.live(acc.id, 'exercises')).toHaveLength(2);
  });

  it('παλιό αντίγραφο όλης της συσκευής δεν αναιρεί νεότερη αλλαγή', async () => {
    await updateExercise(bench.id, { name: 'Πάγκος' });
    const later = new Date(Date.now() + 60_000).toISOString();
    const untouched = { ...bench, created_at: later, updated_at: later };
    const res = await importAll(
      JSON.stringify({
        format: 'anabasis-backup',
        version: 3,
        scope: 'device',
        data: { exercises: [untouched] },
      }),
    );
    expect(res).toMatchObject({ ok: true, skipped: 1 });
    expect((await db.exercises.get(bench.id))!.name).toBe('Πάγκος');
  });

  it('η διαγραφή όλων επαναφέρει τα έτοιμα, και στις άλλες συσκευές', async () => {
    await signup('a@example.com');
    await editEverything();
    await syncNow();
    const openPhone = await parkDevice();

    await freshDevice();
    await login('a@example.com');
    await deleteCurrentProfileData();
    await syncNow();
    expect((await db.exercises.get(bench.id))!.name).toBe('Bench Press');

    await openPhone();
    await syncNow();
    expect((await db.exercises.get(bench.id))!.name).toBe('Bench Press');
    expect((await db.exercises.get(dips.id))!.is_archived).toBe(false);
    expect(await stepNames()).toEqual(steps.map((s) => `${s.step_number}. ${s.name}`));
    expect((await listActivities()).map((a) => a.key)).toContain('swim');
  });
});
