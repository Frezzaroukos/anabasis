import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './schema';
import { setCurrentUserId } from './session';
import {
  addProgramExercise,
  addSet,
  addSkillStep,
  createActivity,
  createExercise,
  createProfile,
  createProgram,
  createProgramDay,
  createSkill,
  exportAll,
  exportProfile,
  importAll,
  importBodyMetrics,
  previewImport,
  saveBodyMetric,
  startWorkout,
} from './queries';
import { createGoal } from './goals';
import { createScheduledSession } from './scheduledSessions';
import { getCurrentUserId } from './session';

/**
 * Το backup είναι η ΜΟΝΗ γραμμή άμυνας ενός no-backend app. Η v1 του format
 * εξήγαγε 8/16 πίνακες: μια «πλήρης» επαναφορά έχανε σιωπηλά goals, programs,
 * body metrics, activities και custom skills. Αυτό το αρχείο φυλάει το
 * round-trip: ό,τι γράφει ο χρήστης πρέπει να επιζεί export → wipe → import.
 */

const TABLES_WIPED = [
  'goals',
  'programs',
  'program_exercises',
  'body_metrics',
  'activities',
  'skills',
  'skill_steps',
  'exercises',
  'scheduled_sessions',
] as const;

beforeEach(async () => {
  setCurrentUserId('backup-test-profile');
  for (const name of TABLES_WIPED) await db.table(name).clear();
});

describe('backup round-trip', () => {
  it('restores every user-data table, not just the original 8', async () => {
    const ex = await createExercise({ name: 'Zercher Squat' });
    const program = await createProgram('Push A');
    await addProgramExercise(program.id, { exercise_id: ex.id });
    await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    await importBodyMetrics([{ date: '2026-08-01', patch: { calories_in: 2500 } }]);
    await createActivity({ label: 'Παρκούρ' });
    await createSkill({ name: 'One-arm Hang' });
    await createScheduledSession({ date: '2026-08-02', time: '18:00', title: 'Planner Backup' });

    const json = await exportAll();
    for (const name of TABLES_WIPED) await db.table(name).clear();
    expect(await db.goals.count()).toBe(0);

    const res = await importAll(json);
    expect(res.ok).toBe(true);

    expect(await db.goals.count()).toBe(1);
    expect(await db.programs.count()).toBe(1);
    expect(await db.program_exercises.count()).toBe(1);
    expect(await db.body_metrics.count()).toBe(1);
    expect((await db.activities.toArray()).some((a) => a.label === 'Παρκούρ')).toBe(true);
    expect((await db.skills.toArray()).some((s) => s.name === 'One-arm Hang')).toBe(true);
    expect((await db.exercises.toArray()).some((e) => e.name === 'Zercher Squat')).toBe(true);
    expect((await db.scheduled_sessions.toArray()).some((s) => s.title === 'Planner Backup')).toBe(true);
  });

  it('rolls back atomically when the database refuses a write', async () => {
    await createExercise({ name: 'Zercher Squat' });
    await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    const json = await exportAll();
    await db.exercises.clear();
    await db.goals.clear();
    // Οι στόχοι γράφονται μετά τις ασκήσεις: δεν πρέπει να μείνουν ούτε αυτές.
    const refuse = vi.spyOn(db.goals, 'bulkPut').mockRejectedValue(new Error('disk full'));

    const res = await importAll(json);
    refuse.mockRestore();
    expect(res).toMatchObject({ ok: false, message: 'importFailed' });
    expect(await db.exercises.count()).toBe(0);
    expect(await db.goals.count()).toBe(0);
  });

  it('still accepts a v1 backup file (fewer tables)', async () => {
    const v1 = {
      format: 'anabasis-backup',
      version: 1,
      exported_at: '2026-08-01T00:00:00.000Z',
      data: {
        exercises: [
          {
            id: 'v1-ex',
            user_id: 'backup-test-profile',
            name: 'Old Backup Exercise',
            category: 'other',
            movement_type: 'compound',
            is_seeded: 0,
            created_at: '2026-08-01T00:00:00.000Z',
            updated_at: '2026-08-01T00:00:00.000Z',
          },
        ],
      },
    };
    const res = await importAll(JSON.stringify(v1));
    expect(res.ok).toBe(true);
    expect(await db.exercises.get('v1-ex')).toBeTruthy();
  });
});

/**
 * Codex audit §2: το `exportAll` έβγαζε ΟΛΑ τα προφίλ ενώ το UI έλεγε «your
 * data». Το `exportProfile` βγάζει ΜΟΝΟ το ενεργό προφίλ — μαζί με τα child rows
 * του (sets/skill_steps/program_days/program_exercises μέσω parent) και τίποτα
 * από άλλο προφίλ στην ίδια συσκευή.
 */
describe('exportProfile (current-profile scope)', () => {
  const SCOPED = [
    'users', 'exercises', 'workouts', 'sets', 'skills', 'skill_steps',
    'programs', 'program_days', 'program_exercises', 'goals', 'scheduled_sessions',
  ] as const;

  async function seedProfile(name: string) {
    const profile = await createProfile(name);
    setCurrentUserId(profile.id);
    const ex = await createExercise({ name: `${name} Press` });
    const w = await startWorkout('strength');
    await addSet({ workout_id: w.id, exercise_id: ex.id, weight_kg: 40, bodyweight_kg: null, reps: 5, hold_seconds: null });
    const prog = await createProgram(`${name} Prog`);
    const day = await createProgramDay(prog.id, 'Day 1');
    await addProgramExercise(prog.id, { exercise_id: ex.id, program_day_id: day.id });
    const skill = await createSkill({ name: `${name} Lever` });
    await addSkillStep(skill.id, { name: 'tuck' });
    await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    await createScheduledSession({ date: '2026-08-10', title: `${name} Plan` });
    return profile.id;
  }

  beforeEach(async () => {
    for (const name of SCOPED) await db.table(name).clear();
    await db.custom_trackers.clear();
    await db.custom_tracker_entries.clear();
  });

  it('exports only the active profile and its child rows, never another profile', async () => {
    const idA = await seedProfile('Alpha');
    const idB = await seedProfile('Beta');

    setCurrentUserId(idA);
    const parsed = JSON.parse(await exportProfile());

    expect(parsed.scope).toBe('profile');
    expect(parsed.profile_id).toBe(idA);
    expect(getCurrentUserId()).toBe(idA);

    // Only profile A's own user row.
    expect(parsed.data.users.map((u: { id: string }) => u.id)).toEqual([idA]);
    // Direct-owner table scoped to A.
    expect(parsed.data.workouts.every((w: { user_id: string }) => w.user_id === idA)).toBe(true);
    expect(parsed.data.workouts.length).toBe(1);
    // Child tables (no own user_id) scoped via their parent: exactly A's rows.
    expect(parsed.data.sets.length).toBe(1);
    expect(parsed.data.program_days.length).toBe(1);
    expect(parsed.data.program_exercises.length).toBe(1);
    expect(parsed.data.skill_steps.length).toBe(1);
    expect(parsed.data.scheduled_sessions.length).toBe(1);
    expect(parsed.data.scheduled_sessions[0].user_id).toBe(idA);

    // Beta must not appear ANYWHERE in the serialized backup.
    const blob = JSON.stringify(parsed.data);
    expect(blob).not.toContain(idB);
    expect(blob).not.toContain('Beta');
  });

  it('exportAll stays whole-device and tags scope=device', async () => {
    await seedProfile('Alpha');
    await seedProfile('Beta');
    const parsed = JSON.parse(await exportAll());
    expect(parsed.scope).toBe('device');
    // Both profiles present in the device-wide copy.
    expect(parsed.data.workouts.length).toBe(2);
  });

  it('αρχείο με πολλά προφίλ: όλα περνούν στον λογαριασμό που το ανοίγει', async () => {
    const day = '2026-08-01';
    await seedProfile('Alpha');
    await saveBodyMetric(day, { weight_kg: 80 });
    await seedProfile('Beta');
    await saveBodyMetric(day, { weight_kg: 81 });
    const json = await exportAll();
    for (const name of [...SCOPED, 'body_metrics', 'personal_records']) await db.table(name).clear();

    setCurrentUserId('my-account');
    expect((await importAll(json)).ok).toBe(true);

    for (const name of ['workouts', 'goals', 'programs', 'personal_records']) {
      const rows = await db.table(name).toArray();
      expect(rows.length, name).toBeGreaterThan(1);
      expect(new Set(rows.map((r) => r.user_id)), name).toEqual(new Set(['my-account']));
    }
    // Ένα όνομα και μία μέτρηση τη μέρα: μένει η πιο πρόσφατη.
    expect(await db.users.toArray()).toMatchObject([{ id: 'my-account', display_name: 'Beta' }]);
    expect(await db.body_metrics.toArray()).toMatchObject([{ user_id: 'my-account', weight_kg: 81 }]);
  });

  it('παλιότερο ιστορικό παίρνει πίσω τα ρεκόρ του', async () => {
    const ex = await createExercise({ name: 'Zercher Squat' });
    const log = async (day: string, weight_kg: number) => {
      const w = await startWorkout('strength', day);
      await addSet({ workout_id: w.id, exercise_id: ex.id, weight_kg, bodyweight_kg: null, reps: 5, hold_seconds: null });
    };
    const heaviest = async () =>
      (await db.personal_records.where('exercise_id').equals(ex.id).toArray())
        .filter((r) => r.type === 'max_weight' && r.deleted_at == null)
        .map((r) => r.value)
        .sort((a, b) => a - b);

    await log('2026-01-10', 100);
    const json = await exportAll();
    for (const name of ['workouts', 'sets', 'personal_records']) await db.table(name).clear();
    await log('2026-05-10', 60);
    await log('2026-06-10', 70);
    expect(await heaviest()).toEqual([60, 70]);

    await importAll(json);
    expect(await heaviest()).toEqual([100]);
  });
});

/**
 * Codex audit §2: import έκανε τυφλό bulkPut — ένα παλιό backup πατούσε σιωπηλά
 * νεότερα rows (lost update), δεν τσέκαρε version, και δεν υπήρχε preview.
 */
describe('import policy — version gate, LWW, preview', () => {
  beforeEach(async () => {
    setCurrentUserId('import-policy');
    await db.exercises.clear();
  });

  it('rejects a backup from a newer format version', async () => {
    const res = await importAll(
      JSON.stringify({ format: 'anabasis-backup', version: 99, data: {} }),
    );
    expect(res.ok).toBe(false);
    expect(res.message).toBe('backupTooNew');
  });

  it('an older backup does NOT clobber a newer local row', async () => {
    const ex = await createExercise({ name: 'Local Newer' }); // updated_at = now (2026)
    const stale = {
      format: 'anabasis-backup',
      version: 3,
      scope: 'profile',
      data: { exercises: [{ ...ex, name: 'Stale Name', updated_at: '2000-01-01T00:00:00.000Z' }] },
    };

    const res = await importAll(JSON.stringify(stale));

    expect(res.ok).toBe(true);
    expect(res.skipped).toBe(1);
    expect((await db.exercises.get(ex.id))!.name).toBe('Local Newer');
  });

  it('a newer backup DOES update the local row', async () => {
    const ex = await createExercise({ name: 'Local Old' });
    const fresh = {
      format: 'anabasis-backup',
      version: 3,
      data: { exercises: [{ ...ex, name: 'From Backup', updated_at: '2999-01-01T00:00:00.000Z' }] },
    };

    const res = await importAll(JSON.stringify(fresh));

    expect(res.ok).toBe(true);
    expect(res.skipped).toBe(0);
    expect((await db.exercises.get(ex.id))!.name).toBe('From Backup');
  });

  it('previewImport reports add/update/skip and writes NOTHING', async () => {
    const existing = await createExercise({ name: 'Existing' });
    const json = JSON.stringify({
      format: 'anabasis-backup',
      version: 3,
      data: {
        exercises: [
          { ...existing, name: 'Would Update', updated_at: '2999-01-01T00:00:00.000Z' },
          { id: 'brand-new-id', name: 'New', updated_at: '2999-01-01T00:00:00.000Z' },
        ],
      },
    });

    const p = await previewImport(json);

    expect(p.ok).toBe(true);
    expect(p.version).toBe(3);
    expect(p.update).toBe(1);
    expect(p.add).toBe(1);
    expect(p.skip).toBe(0);

    // Στεγνό: τίποτα δεν γράφτηκε.
    expect(await db.exercises.get('brand-new-id')).toBeUndefined();
    expect((await db.exercises.get(existing.id))!.name).toBe('Existing');
  });

  it('previewImport flags a too-new backup without throwing', async () => {
    const p = await previewImport(
      JSON.stringify({ format: 'anabasis-backup', version: 99, data: {} }),
    );
    expect(p.ok).toBe(false);
    expect(p.message).toBe('backupTooNew');
  });
});

describe('επαναφορά χωρίς συγκατάθεση για βάρος', () => {
  const rows = {
    exercises: [{ id: 'nb-ex', user_id: 'x', name: 'Pull-ups', is_bodyweight: true }],
    workouts: [{ id: 'nb-w', user_id: 'x', started_at: '2026-12-01T10:00:00.000Z' }],
    sets: [
      { id: 'nb-s', workout_id: 'nb-w', exercise_id: 'nb-ex', set_number: 1, weight_kg: 20, reps: 5, bodyweight_kg: 80 },
    ],
    body_metrics: [{ id: 'nb-m', user_id: 'x', date: '2026-12-01', weight_kg: 80 }],
  };
  const stamp = { created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z' };
  const file = JSON.stringify({
    format: 'anabasis-backup',
    version: 1,
    data: Object.fromEntries(
      Object.entries(rows).map(([name, list]) => [name, list.map((row) => ({ ...stamp, ...row }))]),
    ),
  });

  beforeEach(async () => {
    setCurrentUserId('no-body');
    await Promise.all([db.sets.delete('nb-s'), db.body_metrics.delete('nb-m'), db.workouts.delete('nb-w')]);
  });

  it('περνούν οι προπονήσεις, όχι το σώμα', async () => {
    expect((await importAll(file, { withoutBody: true })).ok).toBe(true);
    expect(await db.sets.get('nb-s')).toMatchObject({ weight_kg: 20, reps: 5, bodyweight_kg: null });
    expect(await db.body_metrics.get('nb-m')).toBeUndefined();
  });

  it('με συγκατάθεση περνούν όλα', async () => {
    expect((await importAll(file)).ok).toBe(true);
    expect((await db.sets.get('nb-s'))?.bodyweight_kg).toBe(80);
    expect((await db.body_metrics.get('nb-m'))?.weight_kg).toBe(80);
  });
});
