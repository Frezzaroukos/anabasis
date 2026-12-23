import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/schema';
import { bootstrapDB } from '../db/bootstrap';
import { DEFAULT_USER_ID, setCurrentUserId } from '../db/session';
import {
  achieveStep,
  addProgramExercise,
  addSet,
  addSkillStep,
  createExercise,
  createProgram,
  createProgramDay,
  createSkill,
  deleteProgramDay,
  listProgramDays,
  localDay,
  startWorkout,
  undoStep,
} from '../db/queries';
import { createScheduledSession } from '../db/scheduledSessions';
import {
  fullResync,
  initAutoSync,
  PUSH_SCHEMA_VERSION,
  syncNow,
  whenInitialSyncSettled,
} from './index';

/**
 * Sync engine — mocked fetch (vi.stubGlobal). Ελέγχουμε το ΣΥΜΒΟΛΑΙΟ, όχι τον
 * (ανύπαρκτο ακόμα) πραγματικό server: σχήμα αιτημάτων, φιλτράρισμα στον
 * τρέχοντα χρήστη, has_more drain, 401 → σιωπηλό sign-out, offline → cursors
 * ανέγγιχτα.
 */

const ACCOUNT = {
  id: DEFAULT_USER_ID,
  email: 'lifter@example.com',
  role: 'user' as const,
  created_at: '2026-01-01T00:00:00.000Z',
};

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(handlers: {
  push?: (call: FetchCall) => Response;
  pull?: (call: FetchCall) => Response;
}): { fn: ReturnType<typeof vi.fn>; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const call: FetchCall = { url, init };
    calls.push(call);
    if (url.includes('/sync/push')) {
      return handlers.push ? handlers.push(call) : jsonResponse({ cursor: 1 });
    }
    if (url.includes('/sync/pull')) {
      return handlers.pull ? handlers.pull(call) : jsonResponse({ changes: [], cursor: 0, has_more: false });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

function body(call: FetchCall): Record<string, unknown> {
  return JSON.parse(call.init?.body as string) as Record<string, unknown>;
}

/**
 * Αυτό το vitest env δεν έχει globalThis.localStorage (Node 26 experimental
 * global, jsdom δεν το γεμίζει χωρίς `url`) — ίδιος λόγος που session.ts/
 * theme.ts/client.ts διαβάζουν πάντα μέσω optional chaining. Το sync/auth
 * layer ΒΑΣΙΖΕΤΑΙ σε πραγματικό localStorage behaviour, οπότε stub εδώ.
 */
function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
}

beforeAll(async () => {
  await bootstrapDB();
});

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  setCurrentUserId(DEFAULT_USER_ID);
  localStorage.setItem('anabasis.auth', JSON.stringify({ token: 'tok-123', account: ACCOUNT }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Ανοιχτό προφίλ και συνδεδεμένος λογαριασμός είναι πάντα το ίδιο πρόσωπο. */
function signInAs(userId: string): void {
  setCurrentUserId(userId);
  localStorage.setItem(
    'anabasis.auth',
    JSON.stringify({ token: 'tok-123', account: { ...ACCOUNT, id: userId } }),
  );
}

describe('syncNow — push', () => {
  it('στέλνει μόνο rows του τρέχοντος χρήστη, με το σωστό σχήμα ({ changes: [{ tbl, rows }] })', async () => {
    await createExercise({ name: 'Sync Test Exercise' });
    const { calls } = stubFetch({});

    await syncNow();

    const pushCall = calls.find((c) => c.url.includes('/sync/push'));
    expect(pushCall).toBeTruthy();
    expect(pushCall!.init?.headers).toMatchObject({ Authorization: 'Bearer tok-123' });

    const req = body(pushCall!);
    expect(Array.isArray(req.changes)).toBe(true);
    const changes = req.changes as Array<{ tbl: string; rows: Array<Record<string, unknown>> }>;
    const exercises = changes.find((c) => c.tbl === 'exercises');
    expect(exercises).toBeTruthy();
    expect(exercises!.rows.some((r) => r.name === 'Sync Test Exercise')).toBe(true);
    for (const change of changes) {
      for (const row of change.rows) {
        // 'users': το PK είναι id, δεν κουβαλά δικό του user_id.
        if (change.tbl === 'users') expect(row.id).toBe(DEFAULT_USER_ID);
        else expect(row.user_id).toBe(DEFAULT_USER_ID);
      }
    }
  });

  it('στέλνει τα scheduled_sessions στον server (planner v19)', async () => {
    const scheduled = await createScheduledSession({
      date: localDay(),
      time: '18:30',
      title: 'Planner sync',
    });
    const { calls } = stubFetch({});

    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    const synced = changes
      .find((change) => change.tbl === 'scheduled_sessions')
      ?.rows.find((row) => row.id === scheduled.id);
    expect(synced).toMatchObject({
      title: 'Planner sync',
      date: localDay(),
      status: 'planned',
      user_id: DEFAULT_USER_ID,
    });
  });

  it('μεταφέρει τα rest-pause mini-sets μέσα στο set row', async () => {
    const workout = await startWorkout('strength');
    const exercise = await createExercise({ name: 'Rest-pause Sync' });
    const set = await addSet({
      workout_id: workout.id,
      exercise_id: exercise.id,
      weight_kg: 40,
      bodyweight_kg: null,
      reps: 8,
      rest_pause_reps: [3, 2],
      hold_seconds: null,
      set_type: 'rest_pause',
    });
    const { calls } = stubFetch({});

    await fullResync();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    const synced = changes.find((change) => change.tbl === 'sets')?.rows.find(
      (row) => row.id === set.id,
    );
    expect(synced).toMatchObject({ rest_pause_reps: [3, 2], user_id: DEFAULT_USER_ID });
  });
});

/**
 * Οι ΜΕΡΕΣ του προγράμματος έλειπαν από το sync ενώ οι ασκήσεις τους έφευγαν
 * κανονικά — σε δεύτερη συσκευή τα program_exercises κατέληγαν με
 * `program_day_id` που έδειχνε σε μέρα που δεν υπήρχε.
 */
describe('syncNow — δομή πολλαπλών ημερών', () => {
  it('στέλνει τις μέρες μαζί με τις ασκήσεις τους, με injected user_id', async () => {
    const program = await createProgram('Split');
    const upper = await createProgramDay(program.id, 'Upper');
    await addProgramExercise(program.id, {
      exercise_id: 'ex-pull',
      program_day_id: upper.id,
      target_sets: 3,
    });
    const { calls } = stubFetch({});

    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;

    const days = changes.find((c) => c.tbl === 'program_days');
    expect(days, 'τα program_days πρέπει να μπαίνουν στο push').toBeTruthy();
    const day = days!.rows.find((r) => r.id === upper.id)!;
    expect(day.name).toBe('Upper');
    // Χωρίς user_id ο server απαντά wrong_user και ΟΛΟ το push απορρίπτεται.
    expect(day.user_id).toBe(DEFAULT_USER_ID);

    // Η άσκηση δείχνει στη μέρα που μόλις στάλθηκε — όχι σε ορφανό id.
    const exercises = changes.find((c) => c.tbl === 'program_exercises');
    expect(exercises!.rows.some((r) => r.program_day_id === upper.id)).toBe(true);
  });

  it('μέρες ΑΛΛΟΥ προφίλ δεν φεύγουν ποτέ', async () => {
    const program = await createProgram('Mine');
    await createProgramDay(program.id, 'Upper');

    setCurrentUserId('some-other-profile');
    const otherProgram = await createProgram('Theirs');
    await createProgramDay(otherProgram.id, 'Legs');
    setCurrentUserId(DEFAULT_USER_ID);

    const { calls } = stubFetch({});
    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    const days = changes.find((c) => c.tbl === 'program_days');
    expect(days!.rows.every((r) => r.name !== 'Legs')).toBe(true);
  });

  it('pull γράφει τις μέρες τοπικά — το πρόγραμμα δεν φαίνεται πια flat', async () => {
    const program = await createProgram('Pulled');
    const incoming = {
      id: 'day-from-other-device',
      program_id: program.id,
      name: 'Push',
      position: 0,
      user_id: DEFAULT_USER_ID,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };
    stubFetch({
      pull: () =>
        jsonResponse({
          changes: [{ tbl: 'program_days', rows: [incoming] }],
          cursor: 7,
          has_more: false,
        }),
    });

    await syncNow();

    const days = await listProgramDays(program.id);
    expect(days.map((d) => d.name)).toEqual(['Push']);
  });
});

describe('soft delete δομής προγράμματος — η διαγραφή ταξιδεύει', () => {
  it('διαγραμμένη μέρα φεύγει ως tombstone (deleted_at) και κρύβεται τοπικά', async () => {
    const program = await createProgram('Split');
    const upper = await createProgramDay(program.id, 'Upper');
    await addProgramExercise(program.id, { exercise_id: 'ex-pull', program_day_id: upper.id });
    // Πρώτο sync: όλα καθαρά.
    stubFetch({});
    await syncNow();

    await deleteProgramDay(upper.id);
    const { calls } = stubFetch({});
    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    // Hard delete = τίποτα στο push = η άλλη συσκευή δεν μαθαίνει ποτέ.
    const day = changes.find((c) => c.tbl === 'program_days')!.rows.find((r) => r.id === upper.id)!;
    expect(day.deleted_at).toBeTruthy();
    const pe = changes.find((c) => c.tbl === 'program_exercises')!.rows.find(
      (r) => r.program_day_id === upper.id,
    )!;
    expect(pe.deleted_at).toBeTruthy();

    // Και τοπικά εξαφανίζεται από κάθε ανάγνωση.
    expect(await listProgramDays(program.id)).toEqual([]);
  });

  it('tombstone μέρας από άλλη συσκευή την κρύβει κι εδώ', async () => {
    const program = await createProgram('Split');
    const upper = await createProgramDay(program.id, 'Upper');
    stubFetch({
      pull: () =>
        jsonResponse({
          changes: [{ tbl: 'program_days', rows: [{ ...upper, user_id: DEFAULT_USER_ID,
            deleted_at: '2099-02-01T00:00:00.000Z', updated_at: '2099-02-01T00:00:00.000Z' }] }],
          cursor: 9, has_more: false,
        }),
    });
    await syncNow();
    expect(await listProgramDays(program.id)).toEqual([]);
  });
});

describe('backfill νέου πίνακα στο push set', () => {
  it('στέλνει ΠΑΛΙΕΣ μέρες που δεν πρόλαβαν ποτέ το cutoff', async () => {
    const program = await createProgram('Legacy');
    const day = await createProgramDay(program.id, 'Old Upper');
    // Μέρα φτιαγμένη ΠΡΙΝ από το τελευταίο push — με σκέτο cutoff δεν θα έφευγε ποτέ.
    await db.program_days.update(day.id, { updated_at: '2020-01-01T00:00:00.000Z' });
    // Ίδιο σενάριο για τον νέο πίνακα του v19 (planner).
    const scheduled = await createScheduledSession({ date: '2026-01-02', title: 'Old Plan' });
    await db.scheduled_sessions.update(scheduled.id, {
      updated_at: '2020-01-01T00:00:00.000Z',
    });
    localStorage.setItem(
      'anabasis.sync',
      JSON.stringify({ pullCursor: 0, lastPushAt: '2026-01-01T00:00:00.000Z', epoch: null }),
    );

    const { calls } = stubFetch({});
    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    const days = changes.find((c) => c.tbl === 'program_days');
    expect(days!.rows.some((r) => r.id === day.id)).toBe(true);
    const planned = changes.find((c) => c.tbl === 'scheduled_sessions');
    expect(planned!.rows.some((r) => r.id === scheduled.id)).toBe(true);

    // Δεύτερο sync: το backfill έγινε, γυρνάμε σε incremental.
    const second = stubFetch({});
    await syncNow();
    const secondChanges = body(second.calls.find((c) => c.url.includes('/sync/push'))!)
      .changes as Array<{ tbl: string; rows: Array<Record<string, unknown>> }>;
    const secondDays = secondChanges.find((c) => c.tbl === 'program_days');
    expect(secondDays?.rows.some((r) => r.id === day.id) ?? false).toBe(false);
    const secondPlanned = secondChanges.find((c) => c.tbl === 'scheduled_sessions');
    expect(secondPlanned?.rows.some((r) => r.id === scheduled.id) ?? false).toBe(false);
  });
});

describe('syncNow — pull', () => {
  it('κανονικοποιεί set από παλιό client χωρίς rest_pause_reps', async () => {
    const workout = await startWorkout('strength');
    const exercise = await createExercise({ name: 'Legacy Synced Set' });
    const incoming = {
      id: 'legacy-set-without-mini-reps',
      workout_id: workout.id,
      exercise_id: exercise.id,
      set_number: 1,
      weight_kg: 20,
      bodyweight_kg: null,
      reps: 10,
      hold_seconds: null,
      rpe: null,
      rir: null,
      tempo: null,
      is_warmup: false,
      is_failure: false,
      set_type: 'normal',
      group_id: null,
      notes: null,
      rest_seconds: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
      user_id: DEFAULT_USER_ID,
    };
    stubFetch({
      pull: () => jsonResponse({
        changes: [{ tbl: 'sets', rows: [incoming] }],
        cursor: 1,
        has_more: false,
      }),
    });

    await syncNow();

    expect((await db.sets.get(incoming.id))?.rest_pause_reps).toEqual([]);
  });

  it('εφαρμόζει rows ΚΑΙ tombstones, προχωρά τον cursor', async () => {
    const normalId = 'sync-pull-normal';
    const tombstoneId = 'sync-pull-tombstone';
    stubFetch({
      pull: () =>
        jsonResponse({
          changes: [
            {
              tbl: 'exercises',
              rows: [
                {
                  id: normalId,
                  user_id: DEFAULT_USER_ID,
                  name: 'Pulled Exercise',
                  category: 'other',
                  movement_type: 'compound',
                  equipment: [],
                  is_weighted: true,
                  is_bodyweight: false,
                  default_unit: 'kg',
                  notes: null,
                  is_archived: false,
                  created_at: '2026-01-01T00:00:00.000Z',
                  updated_at: '2026-01-01T00:00:00.000Z',
                  deleted_at: null,
                },
                {
                  id: tombstoneId,
                  user_id: DEFAULT_USER_ID,
                  name: 'Deleted elsewhere',
                  category: 'other',
                  movement_type: 'compound',
                  equipment: [],
                  is_weighted: true,
                  is_bodyweight: false,
                  default_unit: 'kg',
                  notes: null,
                  is_archived: false,
                  created_at: '2026-01-01T00:00:00.000Z',
                  updated_at: '2026-01-02T00:00:00.000Z',
                  deleted_at: '2026-01-02T00:00:00.000Z',
                },
              ],
            },
          ],
          cursor: 42,
          has_more: false,
        }),
    });

    await syncNow();

    const applied = await db.exercises.get(normalId);
    expect(applied?.name).toBe('Pulled Exercise');
    const tombstone = await db.exercises.get(tombstoneId);
    expect(tombstone?.deleted_at).toBe('2026-01-02T00:00:00.000Z');

    const cursors = JSON.parse(localStorage.getItem('anabasis.sync')!) as { pullCursor: number };
    expect(cursors.pullCursor).toBe(42);
  });

  it('ακολουθεί has_more μέχρι να αδειάσει', async () => {
    let pullCalls = 0;
    const { calls } = stubFetch({
      pull: () => {
        pullCalls += 1;
        return pullCalls === 1
          ? jsonResponse({ changes: [], cursor: 5, has_more: true })
          : jsonResponse({ changes: [], cursor: 10, has_more: false });
      },
    });

    await syncNow();

    const pullReqs = calls.filter((c) => c.url.includes('/sync/pull'));
    expect(pullReqs).toHaveLength(2);
    expect(body(pullReqs[0]!)).toMatchObject({ cursor: 0 });
    expect(body(pullReqs[1]!)).toMatchObject({ cursor: 5 });

    const cursors = JSON.parse(localStorage.getItem('anabasis.sync')!) as { pullCursor: number };
    expect(cursors.pullCursor).toBe(10);
  });
});

describe('ανοιχτό προφίλ ≠ συνδεδεμένος λογαριασμός', () => {
  it('δεν στέλνει τίποτα στον λογαριασμό άλλου', async () => {
    setCurrentUserId('someone-else');
    await createExercise({ name: 'Not Yours' });
    const { calls } = stubFetch({});
    await syncNow();
    expect(calls).toHaveLength(0);
    setCurrentUserId(DEFAULT_USER_ID);
  });
});

describe('σφάλματα δικτύου', () => {
  it('401 κατά το sync κάνει σιωπηλό sign-out (καθαρίζει localStorage, δεν πετάει)', async () => {
    stubFetch({
      push: () => jsonResponse({ error: 'expired_token', message: 'Token expired' }, 401),
    });

    await expect(syncNow()).resolves.toBeUndefined();
    expect(localStorage.getItem('anabasis.auth')).toBeNull();
  });

  it('offline (fetch reject) αφήνει τα cursors ανέγγιχτα', async () => {
    const fn = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fn);

    await expect(syncNow()).resolves.toBeUndefined();
    expect(localStorage.getItem('anabasis.sync')).toBeNull();
  });
});

describe('fullResync', () => {
  it('σπρώχνει τα πάντα (χωρίς cutoff) και ξεκινά pull από cursor 0', async () => {
    await createExercise({ name: 'Full Resync Exercise' });
    const { calls } = stubFetch({});

    await fullResync();

    const pullReq = calls.find((c) => c.url.includes('/sync/pull'));
    expect(body(pullReq!)).toMatchObject({ cursor: 0 });

    const cursors = JSON.parse(localStorage.getItem('anabasis.sync')!) as { pullCursor: number };
    expect(cursors.pullCursor).toBe(0);
  });
});

describe('epoch (restore-desync protection)', () => {
  it('σε αλλαγή epoch: μηδενίζει cursor, ξανασπρώχνει όλα, ξανακατεβάζει από 0', async () => {
    // 1ο sync: server epoch 'aaa' — αποθηκεύεται.
    stubFetch({
      pull: () => jsonResponse({ changes: [], cursor: 7, has_more: false, epoch: 'aaa' }),
    });
    await syncNow();
    expect(JSON.parse(localStorage.getItem('anabasis.sync')!)).toMatchObject({
      epoch: 'aaa',
      pullCursor: 7,
    });

    // 2ο sync: ο server έχει γίνει restore — νέο epoch 'bbb'. Πρέπει: push-all
    // + pull από 0, ΟΧΙ pull από τον νεκρό cursor 7.
    await createExercise({ name: 'Epoch Test Lift' });
    const pullCursors: number[] = [];
    const { calls } = stubFetch({
      pull: (call) => {
        const cursor = (JSON.parse(String(call.init?.body)) as { cursor: number }).cursor;
        pullCursors.push(cursor);
        // Πρώτη απάντηση με το νέο epoch πυροδοτεί το reset· μετά ήσυχα.
        return jsonResponse({ changes: [], cursor: 9, has_more: false, epoch: 'bbb' });
      },
    });
    await syncNow();

    const pushes = calls.filter((c) => c.url.includes('/sync/push'));
    expect(pushes.length).toBeGreaterThan(0); // ξανασπρώχτηκαν τα πάντα
    expect(pullCursors).toContain(0); // και το κατέβασμα ξεκίνησε από 0
    expect(JSON.parse(localStorage.getItem('anabasis.sync')!)).toMatchObject({ epoch: 'bbb' });
  });
});

describe('gc_floor reset (Codex §3 — παλιές offline συσκευές)', () => {
  it('reset_required: μηδενίζει τον cursor και ξανακατεβάζει από 0 (ΟΧΙ re-push ghost)', async () => {
    // Αποθηκευμένος cursor 5, ίδιο epoch (δεν πυροδοτείται το epoch path).
    localStorage.setItem(
      'anabasis.sync',
      JSON.stringify({ pullCursor: 5, epoch: 'e1', lastPushAt: new Date().toISOString() }),
    );

    const pullCursors: number[] = [];
    stubFetch({
      pull: (call) => {
        const cursor = (JSON.parse(String(call.init?.body)) as { cursor: number }).cursor;
        pullCursors.push(cursor);
        // Πίσω από το floor → reset. Το pull από 0 είναι η πηγή αλήθειας.
        if (cursor > 0) {
          return jsonResponse({ changes: [], cursor, has_more: false, epoch: 'e1', reset_required: true });
        }
        return jsonResponse({ changes: [], cursor: 3, has_more: false, epoch: 'e1', reset_required: false });
      },
    });

    await syncNow();

    expect(pullCursors[0]).toBe(5); // ξεκίνησε από τον αποθηκευμένο cursor
    expect(pullCursors).toContain(0); // το reset ξαναξεκίνησε από 0
    // Κατέληξε στον cursor του pull-από-0, όχι στον νεκρό 5.
    expect(
      (JSON.parse(localStorage.getItem('anabasis.sync')!) as { pullCursor: number }).pullCursor,
    ).toBe(3);
  });

  it('reset_required: σβήνει τα τοπικά «φαντάσματα» και ΔΕΝ ανασταίνει τίποτα', async () => {
    // Ξεχωριστός χρήστης ώστε το localBefore του reset να είναι ΜΟΝΟ το ghost
    // (καθαρή απομόνωση — δεν αγγίζει rows άλλων tests).
    const ghostUser = 'ghost-device-user';
    signInAs(ghostUser);

    // «Φάντασμα»: ζωντανή τοπική άσκηση, ΠΑΛΙΑ (synced πριν το boundary), που ο
    // server έχει GC-άρει — δεν θα επιστραφεί στο snapshot από cursor 0.
    const ghost = await createExercise({ name: 'Ghost Lift' });
    await db.exercises.update(ghost.id, { updated_at: '2000-01-01T00:00:00.000Z' });

    // boundary = lastPushAt μεταγενέστερο του ghost → το ghost μετρά ως synced
    // (παλιό), ΟΧΙ ως γνήσια νέα γραμμή. pushSchemaVersion: η τρέχουσα → χωρίς
    // backfill,
    // ώστε το αρχικό push να σέβεται το cutoff και να ΜΗΝ στείλει το παλιό ghost.
    localStorage.setItem(
      'anabasis.sync',
      JSON.stringify({
        pullCursor: 5,
        epoch: 'e1',
        lastPushAt: '2001-01-01T00:00:00.000Z',
        pushSchemaVersion: PUSH_SCHEMA_VERSION,
      }),
    );

    const pushBodies: string[] = [];
    stubFetch({
      push: (call) => {
        pushBodies.push(String(call.init?.body));
        return jsonResponse({ cursor: 1 });
      },
      pull: (call) => {
        const cursor = (JSON.parse(String(call.init?.body)) as { cursor: number }).cursor;
        if (cursor > 0) {
          return jsonResponse({ changes: [], cursor, has_more: false, epoch: 'e1', reset_required: true });
        }
        // Ζωντανό snapshot ΧΩΡΙΣ το ghost — ο server το έχει σβήσει οριστικά.
        return jsonResponse({ changes: [], cursor: 3, has_more: false, epoch: 'e1' });
      },
    });

    await syncNow();

    // 1) Το ghost σβήστηκε τοπικά (δεν μένει στο IndexedDB).
    expect(await db.exercises.get(ghost.id)).toBeUndefined();
    // 2) Δεν ξανα-στάλθηκε ΠΟΤΕ — καμία ανάσταση σβησμένης γραμμής.
    expect(pushBodies.some((b) => b.includes(ghost.id))).toBe(false);

    setCurrentUserId(DEFAULT_USER_ID);
  });
});

describe('gc_floor reset και έτοιμες σκάλες', () => {
  it('σβήνει δικό μου σκαλί που διαγράφηκε αλλού, ποτέ έτοιμο', async () => {
    const user = 'ladder-reset-user';
    signInAs(user);
    const ladder = (await db.skills.filter((s) => s.user_id === null).first())!;
    const builtIn = (await db.skill_steps.where('skill_id').equals(ladder.id).first())!;
    const synced = '2000-01-01T00:00:00.000Z';
    const ghost = await addSkillStep(ladder.id, { name: 'Σβησμένο αλλού' });
    const fresh = await addSkillStep(ladder.id, { name: 'Μόλις γράφτηκε' });
    await db.skill_steps.update(ghost.id, { updated_at: synced });
    await db.skill_steps.update(builtIn.id, { name: 'Αλλαγμένο', updated_at: synced });
    localStorage.setItem(
      'anabasis.sync',
      JSON.stringify({
        pullCursor: 5,
        epoch: 'e1',
        lastPushAt: '2001-01-01T00:00:00.000Z',
        pushSchemaVersion: PUSH_SCHEMA_VERSION,
      }),
    );
    let pushes = 0;
    stubFetch({
      push: () => jsonResponse({ cursor: 5, reset_required: ++pushes === 1 }),
      pull: () => jsonResponse({ changes: [], cursor: 3, has_more: false, epoch: 'e1' }),
    });

    await syncNow();

    expect(await db.skill_steps.get(ghost.id)).toBeUndefined();
    expect(await db.skill_steps.get(fresh.id)).toBeTruthy();
    expect((await db.skill_steps.get(builtIn.id))!.name).toBe('Αλλαγμένο');

    await db.skill_steps.delete(fresh.id);
    await db.skill_steps.put(builtIn);
    setCurrentUserId(DEFAULT_USER_ID);
  });
});

/**
 * Grok QA5 probe (γύρος 3): το push προηγείται του pull, άρα μια συσκευή πίσω
 * από το gc_floor έγραφε στον server ΠΡΙΝ δει το reset_required — resurrection.
 * Τώρα το push κουβαλά τον cursor· ο server απαντά reset_required ΑΠΟ ΤΟ PUSH και
 * ο client κάνει ΠΡΩΤΑ destructive reset (όχι κανονικό pull), μετά ξαναστέλνει
 * μόνο γνήσια νέα. Έλεγχος: ghost δεν ανασταίνεται + γνήσιες αλλαγές δεν χάνονται.
 */
describe('destructiveReset compares instants, not ISO text', () => {
  it('ξαναστέλνει τοπικό row που είναι νεότερο μόνο σε milliseconds', async () => {
    const user = 'frac-reset-user';
    signInAs(user);
    const exercise = await createExercise({ name: 'Local Precise' });
    await db.exercises.update(exercise.id, {
      name: 'Local Precise',
      updated_at: '2026-11-22T10:00:05.950Z',
    });
    localStorage.setItem(
      'anabasis.sync',
      JSON.stringify({
        pullCursor: 5,
        epoch: 'e1',
        lastPushAt: '2026-11-22T09:00:00.000Z',
        pushSchemaVersion: PUSH_SCHEMA_VERSION,
      }),
    );

    let pushCount = 0;
    const pushBodies: string[] = [];
    stubFetch({
      push: (call) => {
        pushCount += 1;
        pushBodies.push(String(call.init?.body));
        return pushCount === 1
          ? jsonResponse({ cursor: 5, reset_required: true })
          : jsonResponse({ cursor: 9, reset_required: false });
      },
      pull: () =>
        jsonResponse({
          changes: [
            {
              tbl: 'exercises',
              rows: [
                {
                  id: exercise.id,
                  user_id: user,
                  name: 'Server Short',
                  updated_at: '2026-11-22T10:00:05.9Z',
                  deleted_at: null,
                },
              ],
            },
          ],
          cursor: 3,
          has_more: false,
          epoch: 'e1',
        }),
    });

    await syncNow();

    expect((await db.exercises.get(exercise.id))!.name).toBe('Local Precise');
    const replay = pushBodies.slice(1).join('\n');
    expect(replay).toContain('Local Precise');
    setCurrentUserId(DEFAULT_USER_ID);
  });
});

describe('gc_floor reset ΑΠΟ το push (push→pull order — Grok probe)', () => {
  it('reset_required στο push: destructive reset — ghost purged, γνήσιο row σώζεται', async () => {
    const probeUser = 'push-reset-probe-user';
    signInAs(probeUser);

    // Ghost: ζωντανό τοπικό row, ΠΑΛΙΟ (synced πριν το boundary, GC-αρισμένο στον
    // server) — δεν περνά το cutoff στο push, καθαρίζεται στον reset.
    const ghost = await createExercise({ name: 'Push Ghost' });
    await db.exercises.update(ghost.id, { updated_at: '2000-01-01T00:00:00.000Z' });
    // Γνήσια νέα τοπική άσκηση (updated_at = τώρα, μετά το boundary) — ΠΡΕΠΕΙ να φύγει.
    const fresh = await createExercise({ name: 'Push Genuine' });

    localStorage.setItem(
      'anabasis.sync',
      JSON.stringify({
        pullCursor: 5, // > 0 → ο client το στέλνει, ο server το κρίνει πίσω από floor
        epoch: 'e1',
        lastPushAt: '2001-01-01T00:00:00.000Z', // boundary: ghost παλιό, fresh νέο
        pushSchemaVersion: PUSH_SCHEMA_VERSION, // τρέχουσα → χωρίς backfill, το push σέβεται το cutoff
      }),
    );

    let pushCount = 0;
    const pushBodies: string[] = [];
    const { calls } = stubFetch({
      push: (call) => {
        pushCount += 1;
        pushBodies.push(String(call.init?.body));
        // 1ο push = η πρόωρη απόπειρα συσκευής πίσω από floor → reset_required.
        // Μετά τον reset ο cursor είναι φρέσκος → το re-push περνά κανονικά.
        return pushCount === 1
          ? jsonResponse({ cursor: 5, reset_required: true })
          : jsonResponse({ cursor: 9, reset_required: false });
      },
      // destructiveReset τραβά από 0· ζωντανό snapshot ΧΩΡΙΣ ghost/fresh.
      pull: () => jsonResponse({ changes: [], cursor: 3, has_more: false, epoch: 'e1' }),
    });

    await syncNow();

    // 1) Το push πυροδότησε τον reset: το πρώτο push πήρε cursor 5, ΔΕΝ έτρεξε
    //    κανονικό pull (μόνο ο reset τραβά, πάντα από cursor 0).
    expect(pushCount).toBeGreaterThanOrEqual(2); // πρόωρο push + re-push μετά τον reset
    const firstPush = JSON.parse(pushBodies[0]!) as { cursor: number };
    expect(firstPush.cursor).toBe(5);
    const pullReqs = calls.filter((c) => c.url.includes('/sync/pull'));
    expect(pullReqs.length).toBeGreaterThan(0);
    expect(pullReqs.every((c) => (JSON.parse(String(c.init?.body)) as { cursor: number }).cursor === 0))
      .toBe(true);

    // 2) Ghost: σβήστηκε τοπικά ΚΑΙ δεν στάλθηκε ΠΟΤΕ (καμία ανάσταση).
    expect(await db.exercises.get(ghost.id)).toBeUndefined();
    expect(pushBodies.some((b) => b.includes(ghost.id))).toBe(false);

    // 3) Γνήσια νέα άσκηση: επιβίωσε τοπικά ΚΑΙ στάλθηκε (δεν χάθηκε).
    expect(await db.exercises.get(fresh.id)).toBeTruthy();
    expect(pushBodies.some((b) => b.includes(fresh.id))).toBe(true);

    // 4) Το boundary (lastPushAt) ΔΕΝ προχώρησε — το reject δεν γράφει cursors,
    //    ώστε ο reset να ξεχωρίζει σωστά ghost από γνήσιο. Το sync ολοκληρώθηκε.
    const sync = JSON.parse(localStorage.getItem('anabasis.sync')!) as {
      lastPushAt: string;
      lastSyncAt: string | null;
    };
    expect(sync.lastPushAt).toBe('2001-01-01T00:00:00.000Z');
    expect(sync.lastSyncAt).not.toBeNull();

    setCurrentUserId(DEFAULT_USER_ID);
  });
});

describe('pull does not clobber a newer local row', () => {
  it('κρατά το νεότερο τοπικό row και το ξαναστέλνει στο επόμενο push', async () => {
    let exerciseId = '';
    let phase: 'warmup' | 'attack' | 'again' = 'warmup';
    const againNames: string[] = [];
    stubFetch({
      push: (call) => {
        if (phase === 'again') {
          const changes = (body(call).changes ?? []) as {
            tbl: string;
            rows: { id?: string; name?: string }[];
          }[];
          for (const change of changes) {
            if (change.tbl !== 'exercises') continue;
            for (const row of change.rows) {
              if (row.name) againNames.push(row.name);
            }
          }
        }
        return jsonResponse({ cursor: 2, reset_required: false });
      },
      pull: () => {
        if (phase === 'warmup') {
          return jsonResponse({ changes: [], cursor: 1, has_more: false, epoch: 'e-lww' });
        }
        return jsonResponse({
          changes: [
            {
              tbl: 'exercises',
              rows: [
                {
                  id: exerciseId,
                  user_id: DEFAULT_USER_ID,
                  name: 'Server Older',
                  updated_at: '2020-01-01T00:00:00.000Z',
                  deleted_at: null,
                },
              ],
            },
          ],
          cursor: 4,
          has_more: false,
          epoch: 'e-lww',
        });
      },
    });

    await syncNow();
    const created = await createExercise({ name: 'Local Newer' });
    exerciseId = created.id;
    phase = 'attack';
    await syncNow();

    expect((await db.exercises.get(exerciseId))!.name).toBe('Local Newer');

    phase = 'again';
    await syncNow();
    expect(againNames).toContain('Local Newer');
    expect((await db.exercises.get(exerciseId))!.name).toBe('Local Newer');
  });
});

describe('two-device unique-index convergence (δεν κολλάει το sync)', () => {
  it('pull ξένου app_settings (ίδιο user_id, άλλο id) ΔΕΝ σκάει — συγκλίνει στον νικητή', async () => {
    // Το bootstrap έχει ήδη φτιάξει ΤΟΠΙΚΟ app_settings για το DEFAULT_USER_ID. Ο
    // server στέλνει row παλιάς συσκευής: ίδιο user_id, τυχαίο id, δικές του επιλογές.
    const localBefore = await db.app_settings.where('user_id').equals(DEFAULT_USER_ID).first();
    expect(localBefore).toBeTruthy();
    const foreign = {
      ...localBefore,
      id: 'device-A-settings-id',
      theme: 'light',
      updated_at: '2026-11-01T00:00:00.000Z',
    };
    stubFetch({
      pull: (call) => {
        const cursor = (JSON.parse(String(call.init?.body)) as { cursor: number }).cursor;
        if (cursor === 0)
          return jsonResponse({
            changes: [{ tbl: 'app_settings', rows: [foreign] }],
            cursor: 5,
            has_more: false,
            epoch: 'e1',
          });
        return jsonResponse({ changes: [], cursor: 5, has_more: false, epoch: 'e1' });
      },
    });

    // Δεν πρέπει να throw· ο cursor πρέπει να προχωρήσει (lastSyncAt τίθεται).
    await fullResync('pull-first');

    const all = await db.app_settings.where('user_id').equals(DEFAULT_USER_ID).toArray();
    expect(all).toHaveLength(1); // ΕΝΑ row, όχι σπασμένος index
    expect(all[0]!.theme).toBe('light'); // οι επιλογές του νίκησαν τις προεπιλογές
    expect(all[0]!.id).toBe(`settings:${DEFAULT_USER_ID}`); // σταθερό id, όχι τυχαίο
    const sync = JSON.parse(localStorage.getItem('anabasis.sync')!);
    expect(sync.lastSyncAt).not.toBeNull(); // το sync ΟΛΟΚΛΗΡΩΘΗΚΕ
  });
})

/**
 * Παλιές ολοκληρώσεις skill (πριν υπάρξει `updated_at` στο row) έμεναν για
 * πάντα τοπικές: το `undefined > cutoff` ήταν false. Το push πρέπει να πέφτει
 * πίσω στο `created_at`, αλλιώς η πρόοδος δεν φτάνει ποτέ σε δεύτερη συσκευή.
 */
describe('syncNow — legacy skill completion', () => {
  it('στέλνει ολοκλήρωση χωρίς updated_at χρησιμοποιώντας το created_at', async () => {
    const skill = await createSkill({ name: 'Legacy Skill' });
    const step = await addSkillStep(skill.id, { name: 'Hang', target_value: 30 });
    const t = new Date().toISOString();
    await db.user_skill_step_completions.put({
      id: 'legacy-completion-1',
      user_id: DEFAULT_USER_ID,
      skill_step_id: step.id,
      achieved_value: 30,
      added_weight_kg: null,
      achieved_at: t,
      workout_id: null,
      notes: null,
      created_at: t,
    });

    const { calls } = stubFetch({});
    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    const completions = changes.find((c) => c.tbl === 'user_skill_step_completions');
    expect(completions?.rows.some((r) => r.id === 'legacy-completion-1')).toBe(true);
  });
});

describe('syncNow — tombstones', () => {
  it('σπρώχνει τη σβησμένη ολοκλήρωση με deleted_at (όχι σαν ζωντανή)', async () => {
    const skill = await createSkill({ name: 'Tombstone Push Skill' });
    const step = await addSkillStep(skill.id, { name: 'Hold', target_value: 5 });
    await achieveStep(skill.id, step.id, 5);
    const completion = await db.user_skill_step_completions
      .where('user_id')
      .equals(DEFAULT_USER_ID)
      .filter((c) => c.skill_step_id === step.id)
      .first();
    expect(completion).toBeTruthy();

    await undoStep(skill.id, step.id);
    const { calls } = stubFetch({});
    await syncNow();

    const changes = body(calls.find((c) => c.url.includes('/sync/push'))!).changes as Array<{
      tbl: string;
      rows: Array<Record<string, unknown>>;
    }>;
    const pushed = changes
      .find((c) => c.tbl === 'user_skill_step_completions')
      ?.rows.find((r) => r.id === completion!.id);
    expect(pushed).toBeTruthy();
    expect(pushed!.deleted_at).toBeTruthy();
  });
});


describe('whenInitialSyncSettled', () => {
  it('χωρίς λογαριασμό επιλύεται αμέσως', async () => {
    localStorage.removeItem('anabasis.auth');
    await expect(whenInitialSyncSettled()).resolves.toBeUndefined();
  });

  it('με λογαριασμό περιμένει ΜΕΧΡΙ να ολοκληρωθεί ο πρώτος επιτυχής κύκλος (pull)', async () => {
    stubFetch({});
    let settled = false;
    const p = whenInitialSyncSettled().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await syncNow();
    await p;
    expect(settled).toBe(true);
  });
});

describe('αυτόματο sync', () => {
  function lockScreen() {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  }

  it('σετ που γράφτηκε όσο έτρεχε αργός κύκλος φεύγει κι αυτό πριν παγώσει το κινητό', async () => {
    const workout = await startWorkout();
    const exercise = (await db.exercises.toArray())[0]!;
    let answerFirst!: () => void;
    const slow = new Promise<void>((resolve) => (answerFirst = resolve));
    const sent: string[] = [];
    let pushes = 0;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (!String(input).includes('/sync/push')) {
        return jsonResponse({ changes: [], cursor: 0, has_more: false });
      }
      sent.push(String(init?.body));
      pushes += 1;
      if (pushes === 1) await slow;
      return jsonResponse({ cursor: pushes });
    });

    const stop = initAutoSync();
    try {
      await vi.waitFor(() => expect(pushes).toBe(1));
      const set = await addSet({
        workout_id: workout.id,
        exercise_id: exercise.id,
        weight_kg: 60,
        bodyweight_kg: null,
        reps: 5,
        hold_seconds: null,
      });
      lockScreen();
      answerFirst();
      await vi.waitFor(() => expect(sent.join()).toContain(set.id));
    } finally {
      stop();
      vi.restoreAllMocks();
    }
  });
});
