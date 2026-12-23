/**
 * Σενάρια με πραγματική σειρά γεγονότων: μία βάση στο cloud, συσκευές που
 * μπαινοβγαίνουν. Κάθε test εδώ περιγράφει απώλεια δεδομένων που ΣΥΝΕΒΑΙΝΕ
 * πριν από τις 23/12/2026.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/schema';
import { bootstrapDB } from '../db/bootstrap';
import { getCurrentUserId, resetSession, setCurrentUserId } from '../db/session';
import {
  achieveStep,
  addSet,
  addSkillStep,
  createActivity,
  createExercise,
  createSkill,
  endWorkout,
  recomputePRsForExercise,
  renameProfile,
  saveBodyMetric,
  startWorkout,
  updateSettings,
} from '../db/queries';
import { createScheduledSession } from '../db/scheduledSessions';
import { exportProfile, importAll, previewImport } from '../db/backup';
import { addTrackerEntry, createTracker } from '../db/trackers';
import { runPRDatesMigration } from '../db/prDatesMigration';
import * as auth from '../api/auth';
import { createMemoryStorage, FakeServer } from '../../test/fakeServer';
import { syncNow } from './index';

let server: FakeServer;
const originalLocation = window.location;

const { logout } = auth;
const login = async (email: string, password: string) =>
  (await auth.login(email, password)).account;
const signup = async (email: string, password: string) =>
  (await auth.signup(email, password)).account;

/** Καινούργια (ή καθαρισμένη) συσκευή: άδεια βάση, άδειο localStorage. */
async function freshDevice(): Promise<void> {
  await Promise.all(db.tables.map((t) => t.clear()));
  vi.stubGlobal('localStorage', createMemoryStorage());
  resetSession();
  await bootstrapDB();
}

beforeEach(async () => {
  server = new FakeServer();
  server.install();
  // @ts-expect-error -- το logout φορτώνει νέα σελίδα· το jsdom δεν το υποστηρίζει
  delete window.location;
  window.location = { ...originalLocation, assign: vi.fn() } as unknown as Location;
  await freshDevice();
});

afterEach(() => {
  window.location = originalLocation;
  vi.unstubAllGlobals();
});

async function logSet(exerciseId: string, weight: number, day: string, reps = 5): Promise<void> {
  const w = await startWorkout('strength');
  await db.workouts.update(w.id, { started_at: `${day}T17:00:00.000Z` });
  await addSet({
    workout_id: w.id,
    exercise_id: exerciseId,
    weight_kg: weight,
    bodyweight_kg: null,
    reps,
    hold_seconds: null,
  });
  await endWorkout(w.id);
}

describe('αποσύνδεση και επανασύνδεση στην ίδια συσκευή', () => {
  async function fillAccount(): Promise<void> {
    const skill = await createSkill({ name: 'Front Lever' });
    const step = await addSkillStep(skill.id, { name: 'Tuck', target_value: 10 });
    await achieveStep(skill.id, step.id, 12);
    await saveBodyMetric('2026-12-01', { weight_kg: 82 });
    await createScheduledSession({ date: '2026-12-30', title: 'Upper' });
  }
  const TABLES = [
    'skills',
    'skill_steps',
    'user_skill_progress',
    'user_skill_step_completions',
    'body_metrics',
    'scheduled_sessions',
  ] as const;

  it('ΔΕΝ σβήνει τίποτα από το cloud', async () => {
    const acc = await signup('a@example.com', 'password-1');
    await fillAccount();
    await syncNow();
    const before = Object.fromEntries(TABLES.map((t) => [t, server.live(acc.id, t).length]));
    expect(Object.values(before).every((n) => n > 0)).toBe(true);

    await logout();
    await login('a@example.com', 'password-1');
    await syncNow();

    const after = Object.fromEntries(TABLES.map((t) => [t, server.live(acc.id, t).length]));
    expect(after).toEqual(before);
    expect(await db.body_metrics.where('user_id').equals(acc.id).count()).toBe(1);
    expect(
      (await db.scheduled_sessions.where('user_id').equals(acc.id).toArray())[0]?.deleted_at,
    ).toBeNull();
  });

  it('αγνοεί tombstones που άφησε πίσω η ΠΑΛΙΑ έκδοση στη συσκευή', async () => {
    const acc = await signup('a@example.com', 'password-1');
    await fillAccount();
    await syncNow();
    const before = server.live(acc.id, 'body_metrics').length;

    // Ό,τι άφηνε το παλιό logout: κανένα `users` row, tombstones με νεότερη ώρα.
    const t = new Date(Date.now() + 1000).toISOString();
    for (const name of ['skills', 'user_skill_progress', 'body_metrics'] as const) {
      await db.table(name).where('user_id').equals(acc.id).modify({ deleted_at: t, updated_at: t });
    }
    await db.users.delete(acc.id);
    localStorage.removeItem('anabasis.auth');
    resetSession();
    await bootstrapDB();

    await login('a@example.com', 'password-1');
    await syncNow();

    expect(server.live(acc.id, 'body_metrics')).toHaveLength(before);
    expect(server.live(acc.id, 'skills')).toHaveLength(1);
    const metric = await db.body_metrics.where('user_id').equals(acc.id).first();
    expect(metric).toBeTruthy();
    expect(metric!.deleted_at ?? null).toBeNull();
  });
});

describe('δεδομένα επισκέπτη που γίνονται λογαριασμός', () => {
  it('μεταφέρει και τους δικούς του μετρητές', async () => {
    const tracker = await createTracker('Muscle-ups', null);
    await addTrackerEntry(tracker.id, 3);

    const acc = await signup('b@example.com', 'password-1');

    expect(server.live(acc.id, 'custom_trackers')).toHaveLength(1);
    expect(server.live(acc.id, 'custom_tracker_entries')).toHaveLength(1);
    expect(await db.custom_trackers.where('user_id').equals(acc.id).count()).toBe(1);
  });
});

describe('ρυθμίσεις και όνομα σε καινούργια συσκευή', () => {
  it('κερδίζουν οι δικές σου, όχι οι προεπιλογές της άδειας συσκευής', async () => {
    const acc = await signup('c@example.com', 'password-1');
    await updateSettings({ theme: 'light', dashboard_cards: [{ key: 'goals', visible: true }] });
    await renameProfile(getCurrentUserId(), 'Κώστας');
    await syncNow();

    for (let i = 0; i < 3; i++) {
      await freshDevice();
      await login('c@example.com', 'password-1');
      await syncNow();
    }

    const local = await db.app_settings.where('user_id').equals(acc.id).toArray();
    expect(local).toHaveLength(1);
    expect(local[0]!.theme).toBe('light');
    expect(local[0]!.dashboard_cards).toEqual([{ key: 'goals', visible: true }]);
    expect((await db.users.get(acc.id))?.display_name).toBe('Κώστας');
    // Μία γραμμή ανά λογαριασμό, όσες συσκευές κι αν μπουν.
    expect(server.all(acc.id, 'app_settings')).toHaveLength(1);
  });

  it('βρίσκει τις πραγματικές ρυθμίσεις κάτω από παλιές προεπιλογές με νεότερη ώρα', async () => {
    server.addAccount('acc-old', 'old@example.com');
    const base = {
      user_id: 'acc-old',
      default_rest_timer_seconds: 180,
      notify_pr: true,
      notify_session_reminder: false,
      notify_rest_timer: true,
      auto_start_rest_timer: true,
      reminder_time: null,
      reminder_days: [],
      show_e1rm: true,
      weight_unit: 'kg',
      coach_enabled: false,
    };
    server.seed('acc-old', 'app_settings', {
      ...base,
      id: 'mine',
      theme: 'light',
      dashboard_cards: [{ key: 'goals', visible: true }],
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-05T00:00:00.000Z',
    });
    server.seed('acc-old', 'app_settings', {
      ...base,
      id: 'later-empty-device',
      theme: 'dark',
      dashboard_cards: [],
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });

    await login('old@example.com', 'x');
    const local = await db.app_settings.where('user_id').equals('acc-old').toArray();
    expect(local).toHaveLength(1);
    expect(local[0]!.theme).toBe('light');
    expect(local[0]!.dashboard_cards).toHaveLength(1);
  });

  it('παλιά εγκατάσταση κρατά τις επιλογές της και παίρνει σταθερό id', async () => {
    const uid = getCurrentUserId();
    const row = (await db.app_settings.where('user_id').equals(uid).first())!;
    await db.app_settings.clear();
    await db.app_settings.add({
      ...row,
      id: 'random-legacy-id',
      theme: 'light',
      updated_at: '2026-11-20T00:00:00.000Z',
    });
    await bootstrapDB();
    const rows = await db.app_settings.where('user_id').equals(uid).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ theme: 'light', updated_at: '2026-11-20T00:00:00.000Z' });
    expect(rows[0]!.id).toBe(`settings:${uid}`);
  });

  it('συνειδητή επιστροφή στις προεπιλογές φτάνει στις άλλες συσκευές', async () => {
    const acc = await signup('d@example.com', 'password-1');
    await updateSettings({ theme: 'light' });
    await syncNow();
    await updateSettings({ theme: 'dark' });
    await syncNow();
    await freshDevice();
    await login('d@example.com', 'password-1');
    expect((await db.app_settings.where('user_id').equals(acc.id).first())?.theme).toBe('dark');
  });
});

describe('ρεκόρ σε δύο συσκευές', () => {
  const key = (r: Record<string, unknown>) =>
    [r.exercise_id ?? r.activity_kind, r.type, r.set_id ?? r.workout_id].join('|');

  it('ο ίδιος υπολογισμός δίνει τις ίδιες γραμμές, όχι διπλές', async () => {
    const acc = await signup('e@example.com', 'password-1');
    const ex = await createExercise({ name: 'Weighted Pull-up' });
    await logSet(ex.id, 20, '2026-11-01');
    await logSet(ex.id, 25, '2026-11-08');
    await syncNow();
    const first = server.live(acc.id, 'personal_records').map(key).sort();
    expect(first.length).toBeGreaterThan(0);

    // Δεύτερη συσκευή: η σύνδεση έληξε, και όσο ήταν εκτός υπολόγισε ΜΟΝΗ της τα
    // ρεκόρ από τα ίδια σετ, με δικά της ids. Μετά ο χρήστης ξανασυνδέεται.
    await freshDevice();
    await login('e@example.com', 'password-1');
    server.expireSessions(acc.id);
    await syncNow();
    await db.personal_records.clear();
    await recomputePRsForExercise(ex.id);
    await login('e@example.com', 'password-1');
    await syncNow();

    const live = server.live(acc.id, 'personal_records').map(key).sort();
    expect(live).toEqual(first);
    const local = (await db.personal_records.toArray()).filter((r) => r.deleted_at == null);
    expect(local.map((r) => key(r as never)).sort()).toEqual(first);
  });

  it('καθαρίζει μόνο του τα διπλά που έχουν ήδη ανέβει', async () => {
    const acc = await signup('f@example.com', 'password-1');
    const ex = await createExercise({ name: 'Weighted Dip' });
    await logSet(ex.id, 30, '2026-11-01');
    await logSet(ex.id, 35, '2026-11-08');
    await syncNow();
    const unique = server.live(acc.id, 'personal_records');
    for (const r of unique) {
      server.seed(acc.id, 'personal_records', { ...r, id: `dup-${r.id}` });
    }
    expect(server.live(acc.id, 'personal_records')).toHaveLength(unique.length * 2);

    await syncNow();
    await syncNow();

    expect(server.live(acc.id, 'personal_records')).toHaveLength(unique.length);
    const local = (await db.personal_records.toArray()).filter((r) => r.deleted_at == null);
    expect(new Set(local.map((r) => key(r as never))).size).toBe(local.length);
    expect(local).toHaveLength(unique.length);
  });

  it('νέα συσκευή δεν ξαναϋπολογίζει όσα κατέβηκαν έτοιμα', async () => {
    await signup('g@example.com', 'password-1');
    const ex = await createExercise({ name: 'Row' });
    await logSet(ex.id, 10, '2026-10-25', 20);
    await logSet(ex.id, 40, '2026-11-01');
    await logSet(ex.id, 40, '2026-11-08', 8); // «περισσότερες reps στο ίδιο φορτίο»
    await syncNow();
    await freshDevice();
    await login('g@example.com', 'password-1');
    expect((await runPRDatesMigration()).status).toBe('skipped');
  });
});

describe('δύο άνθρωποι στην ίδια συσκευή', () => {
  it('όταν λήξει η σύνδεση του πρώτου, ο δεύτερος δεν παίρνει τα δεδομένα του', async () => {
    const a = await signup('first@example.com', 'password-1');
    await saveBodyMetric('2026-12-01', { weight_kg: 91 });
    await syncNow();
    server.expireSessions(a.id);
    await syncNow(); // 401 → αποσύνδεση χωρίς κουμπί
    expect(localStorage.getItem('anabasis.auth')).toBeNull();

    const b = await signup('second@example.com', 'password-1');

    expect(server.all(b.id, 'body_metrics')).toHaveLength(0);
    expect(getCurrentUserId()).toBe(b.id);
    expect(await db.body_metrics.where('user_id').equals(b.id).count()).toBe(0);
  });

  it('όταν ξαναμπεί ο πρώτος, ό,τι έγραψε μετά τη λήξη ανεβαίνει κανονικά', async () => {
    const a = await signup('first@example.com', 'password-1');
    await syncNow();
    server.expireSessions(a.id);
    await syncNow();
    await saveBodyMetric('2026-12-02', { weight_kg: 90 });

    await login('first@example.com', 'password-1');
    expect(server.live(a.id, 'body_metrics')).toHaveLength(1);
  });
});

describe('επαναφορά αντιγράφου', () => {
  async function backupOfFullAccount(): Promise<string> {
    await signup('old@example.com', 'password-1');
    await saveBodyMetric('2026-12-01', { weight_kg: 82 });
    await updateSettings({ theme: 'light' });
    await createActivity({ label: 'Yoga flow' });
    const skill = await createSkill({ name: 'Planche' });
    const step = await addSkillStep(skill.id, { name: 'Lean', target_value: 10 });
    await achieveStep(skill.id, step.id, 10);
    const ex = await createExercise({ name: 'Row' });
    await logSet(ex.id, 40, '2026-11-01');
    return exportProfile();
  }

  it('σε νέο λογαριασμό και καθαρή συσκευή φέρνει τα πάντα και τα ανεβάζει', async () => {
    const json = await backupOfFullAccount();
    await freshDevice();
    const acc = await signup('new@example.com', 'password-1');
    await syncNow();

    const preview = await previewImport(json);
    expect(preview.ok).toBe(true);
    expect(await db.workouts.count()).toBe(0);
    const res = await importAll(json);
    expect(res).toMatchObject({ ok: true });
    const sum = Object.values(res.counts ?? {}).reduce((a, b) => a + b, 0);
    expect(preview.add + preview.update).toBe(sum);

    expect(await db.workouts.where('user_id').equals(acc.id).count()).toBe(1);
    expect((await db.app_settings.where('user_id').equals(acc.id).first())?.theme).toBe('light');

    await syncNow();
    for (const tbl of ['workouts', 'sets', 'body_metrics', 'skills', 'activities'] as const) {
      expect(server.live(acc.id, tbl).length, tbl).toBeGreaterThan(0);
    }
  });

  it('παλιές γραμμές φτάνουν στο cloud ακόμη κι αν η συσκευή έχει ήδη συγχρονιστεί', async () => {
    const acc = await signup('i@example.com', 'password-1');
    await syncNow();
    const old = '2025-01-10T10:00:00.000Z';
    const res = await importAll(
      JSON.stringify({
        format: 'anabasis-backup',
        version: 3,
        scope: 'profile',
        profile_id: acc.id,
        data: {
          body_metrics: [
            { id: 'bm-old', user_id: acc.id, date: '2025-01-10', weight_kg: 78, created_at: old, updated_at: old },
          ],
        },
      }),
    );
    expect(res.ok).toBe(true);
    await syncNow();
    expect(server.live(acc.id, 'body_metrics')).toHaveLength(1);
  });

  it('ίδια μέρα με διαφορετικό id δεν ρίχνει την επαναφορά', async () => {
    const acc = await signup('j@example.com', 'password-1');
    await saveBodyMetric('2026-12-01', { weight_kg: 82 });
    const old = '2026-12-01T06:00:00.000Z';
    const res = await importAll(
      JSON.stringify({
        format: 'anabasis-backup',
        version: 3,
        data: {
          body_metrics: [
            { id: 'other', user_id: acc.id, date: '2026-12-01', weight_kg: 70, created_at: old, updated_at: old },
            { id: 'more', user_id: acc.id, date: '2026-12-02', weight_kg: 81, created_at: old, updated_at: old },
          ],
        },
      }),
    );
    expect(res).toMatchObject({ ok: true, skipped: 1 });
    const rows = await db.body_metrics.where('user_id').equals(acc.id).toArray();
    expect(rows.map((r) => r.weight_kg).sort()).toEqual([81, 82]);
  });
});

describe('σύνδεση και αποσύνδεση', () => {
  it('το login δεν ξαναστέλνει ό,τι μόλις κατέβασε', async () => {
    const acc = await signup('k@example.com', 'password-1');
    const ex = await createExercise({ name: 'Row' });
    await logSet(ex.id, 40, '2026-11-01');
    await syncNow();
    const total = ['workouts', 'sets', 'personal_records', 'exercises'] as const;
    const before = total.map((t) => server.live(acc.id, t).length);

    await freshDevice();
    server.receivedRows = 0;
    await login('k@example.com', 'password-1');
    expect(server.receivedRows).toBeLessThanOrEqual(2); // users + ρυθμίσεις
    expect(total.map((t) => server.live(acc.id, t).length)).toEqual(before);
  });

  it('το logout αφήνει τη συσκευή χωρίς ίχνος του προηγούμενου', async () => {
    const acc = await signup('l@example.com', 'password-1');
    const ex = await createExercise({ name: 'Row' });
    await logSet(ex.id, 40, '2026-11-01');
    localStorage.setItem(`anabasis.pasteMemory.${acc.id}`, '{"a":"b"}');
    localStorage.setItem('anabasis.theme', 'light');
    await logout();

    for (const table of db.tables) {
      const mine = (await table.toArray()).filter((r) => r.user_id === acc.id || r.id === acc.id);
      expect(mine, table.name).toHaveLength(0);
    }
    expect(await db.sets.count()).toBe(0);
    expect(localStorage.getItem(`anabasis.pasteMemory.${acc.id}`)).toBeNull();
    expect(localStorage.getItem('anabasis.sync')).toBeNull();
    expect(localStorage.getItem('anabasis.theme')).toBe('light');
  });

  it('χωρίς δίκτυο δεν χάνεται τίποτα και το sync το λέει «offline»', async () => {
    const acc = await signup('m@example.com', 'password-1');
    await syncNow();
    server.offline = true;
    await saveBodyMetric('2026-12-03', { weight_kg: 81 });
    await syncNow();
    expect(server.live(acc.id, 'body_metrics')).toHaveLength(0);
    server.offline = false;
    await syncNow();
    expect(server.live(acc.id, 'body_metrics')).toHaveLength(1);
  });
});

describe('ίδιο όνομα δραστηριότητας σε δύο συσκευές', () => {
  it('δεν μπλοκάρει το sync', async () => {
    const acc = await signup('h@example.com', 'password-1');
    await syncNow();
    server.seed(acc.id, 'activities', {
      id: 'other-device-yoga',
      user_id: acc.id,
      key: 'yoga-flow',
      label: 'Yoga flow',
      icon: '•',
      dot_class: 'bg-zinc-400',
      uses_sets: false,
      tracks_distance: false,
      is_builtin: false,
      display_order: 9,
      is_archived: false,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    await createActivity({ label: 'Yoga flow' });
    server.seed(acc.id, 'body_metrics', {
      id: 'after-the-conflict',
      user_id: acc.id,
      date: '2026-12-05',
      weight_kg: 80,
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-05T00:00:00.000Z',
    } as never);

    await syncNow();

    // Ό,τι ακολουθεί τη σύγκρουση πρέπει να φτάνει κανονικά.
    expect(await db.body_metrics.get('after-the-conflict')).toBeTruthy();
    expect(await db.activities.where('key').equals('yoga-flow').count()).toBe(1);
  });
});

it('το setCurrentUserId δεν αφήνει κατάσταση ανάμεσα στα tests', () => {
  setCurrentUserId('x');
  resetSession();
  expect(getCurrentUserId()).toMatch(/^local-user/);
});
