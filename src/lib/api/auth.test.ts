import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { bootstrapDB } from '../db/bootstrap';
import { DEFAULT_USER_ID, getCurrentUserId, setCurrentUserId } from '../db/session';
import {
  deleteAccount,
  initMagicLink,
  initOAuthFragment,
  logout,
  repairMissingProfileBinding,
  UnsyncedChangesError,
} from './auth';
import { completeOAuthLogin, readStoredAuth } from './client';
import { queries } from '../db';

/**
 * initOAuthFragment() — OAuth-redirect fragment (server oauth/google/callback
 * → `#oauth=<token>`, βλ. server/API-CONTRACT.md). Mocked fetch (ίδιο μοτίβο
 * με src/lib/sync/index.test.ts): ελέγχουμε το ΣΥΜΒΟΛΑΙΟ — fragment
 * καθαρίζεται πάντα πρώτα, StoredAuth γράφεται/καθαρίζεται σωστά — όχι το
 * πραγματικό δίκτυο.
 */

const ME_RESPONSE = {
  id: DEFAULT_USER_ID, // ίδιο μοτίβο με sync/index.test.ts: no-op migration.
  email: 'oauth@example.com',
  role: 'user' as const,
  created_at: '2026-01-01T00:00:00.000Z',
  last_sync_at: null,
  auth_provider: 'google',
  password_set: false,
  plan: 'free' as const,
  plan_expires_at: null,
  plan_active: false,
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

function stubFetch(handlers: { me?: (call: FetchCall) => Response }): {
  fn: ReturnType<typeof vi.fn>;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const call: FetchCall = { url, init };
    calls.push(call);
    if (url.includes('/me')) return handlers.me ? handlers.me(call) : jsonResponse(ME_RESPONSE);
    if (url.includes('/sync/push')) return jsonResponse({ cursor: 1 });
    if (url.includes('/sync/pull')) return jsonResponse({ changes: [], cursor: 0, has_more: false });
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

/** Ίδιο polyfill με sync/index.test.ts — αυτό το vitest env δεν έχει πάντα
 * globalThis.localStorage έτοιμο για τα module-level stores. */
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
  window.location.hash = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('repairMissingProfileBinding', () => {
  it('binds a cached account when the activeProfile key was lost', async () => {
    const accountId = 'account-repair-missing-profile';
    const profile = await queries.createProfile('repair');
    setCurrentUserId(profile.id);
    completeOAuthLogin('tok-repair', {
      id: accountId,
      email: 'repair@example.com',
      role: 'user',
      created_at: '2026-01-01T00:00:00.000Z',
      auth_provider: 'google',
      password_set: false,
      plan: 'free',
      plan_expires_at: null,
      plan_active: false,
    });
    localStorage.removeItem('anabasis.activeProfile');
    stubFetch({});

    await repairMissingProfileBinding();

    expect(getCurrentUserId()).toBe(accountId);
    expect(localStorage.getItem('anabasis.activeProfile')).toBe(accountId);
    expect(await db.users.get(accountId)).toBeTruthy();
    expect(await db.users.get(profile.id)).toBeUndefined();

    await queries.deleteProfile(accountId);
    setCurrentUserId(DEFAULT_USER_ID);
    await bootstrapDB();
  });

  it('returns to the account profile and leaves another local profile untouched', async () => {
    const accountId = 'account-repair-explicit';
    const mine = await queries.createProfile('mine');
    await queries.migrateProfileUserId(mine.id, accountId);
    const other = await queries.createProfile('someone else');
    setCurrentUserId(other.id);
    await queries.createExercise({ name: 'Theirs' });
    completeOAuthLogin('tok-explicit', {
      id: accountId,
      email: 'explicit@example.com',
      role: 'user',
      created_at: '2026-01-01T00:00:00.000Z',
      auth_provider: 'google',
      password_set: false,
      plan: 'free',
      plan_expires_at: null,
      plan_active: false,
    });
    stubFetch({});

    await repairMissingProfileBinding();

    expect(getCurrentUserId()).toBe(accountId);
    expect(await db.exercises.where('user_id').equals(other.id).count()).toBe(1);
    expect(await db.exercises.where('user_id').equals(accountId).count()).toBe(0);
  });
});

describe('initOAuthFragment', () => {
  it('no-op όταν δεν υπάρχει #oauth= fragment — καθόλου fetch/localStorage write', async () => {
    const { fn } = stubFetch({});

    await initOAuthFragment();

    expect(fn).not.toHaveBeenCalled();
    expect(readStoredAuth()).toBeNull();
  });

  it('διαβάζει το token, καθαρίζει το fragment, και γράφει το StoredAuth από /api/me', async () => {
    window.location.hash = '#oauth=tok-abc-123';
    const { calls } = stubFetch({});

    await initOAuthFragment();

    expect(window.location.hash).toBe('');

    const stored = readStoredAuth();
    expect(stored?.token).toBe('tok-abc-123');
    expect(stored?.account?.email).toBe('oauth@example.com');
    expect(stored?.account?.id).toBe(DEFAULT_USER_ID);

    // Το /api/me στάλθηκε με το fragment token ως bearer.
    const meCall = calls.find((c) => c.url.includes('/me'));
    const authHeader = (meCall?.init?.headers as Record<string, string> | undefined)?.Authorization;
    expect(authHeader).toBe('Bearer tok-abc-123');
  });

  it('βρίσκει το token ανάμεσα σε άλλα fragment κομμάτια (π.χ. #foo=1&oauth=tok-xyz)', async () => {
    window.location.hash = '#foo=1&oauth=tok-xyz';
    stubFetch({});

    await initOAuthFragment();

    expect(readStoredAuth()?.token).toBe('tok-xyz');
  });

  it('καθαρίζει το pending token αν το /api/me αποτύχει (π.χ. ληγμένο token)', async () => {
    window.location.hash = '#oauth=bad-token';
    stubFetch({
      me: () => jsonResponse({ error: 'unauthorized', message: 'nope' }, 401),
    });

    await initOAuthFragment();

    expect(window.location.hash).toBe('');
    expect(readStoredAuth()).toBeNull();
  });
});

/**
 * initMagicLink() — magic-link email login (server /auth/magic/consume →
 * fragment `#magic=<token>`). Το consume επιστρέφει κατευθείαν AuthResponse
 * (token+account), οπότε ΔΕΝ γίνεται δεύτερο /api/me (σε αντίθεση με το OAuth).
 */
describe('initMagicLink', () => {
  const CONSUME_RESPONSE = {
    token: 'sess-from-magic',
    account: {
      id: DEFAULT_USER_ID, // no-op migration, ίδιο μοτίβο με πάνω.
      email: 'magic@example.com',
      role: 'user' as const,
      created_at: '2026-01-01T00:00:00.000Z',
    },
  };

  function stubMagicFetch(): { calls: FetchCall[] } {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        if (url.includes('/auth/magic/consume')) return jsonResponse(CONSUME_RESPONSE);
        if (url.includes('/sync/push')) return jsonResponse({ cursor: 1 });
        if (url.includes('/sync/pull'))
          return jsonResponse({ changes: [], cursor: 0, has_more: false });
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    return { calls };
  }

  it('no-op όταν δεν υπάρχει #magic= fragment', async () => {
    const { calls } = stubMagicFetch();
    await initMagicLink();
    expect(calls).toHaveLength(0);
    expect(readStoredAuth()).toBeNull();
  });

  it('εξαργυρώνει το token, καθαρίζει το fragment, γράφει το StoredAuth', async () => {
    window.location.hash = '#magic=tok-magic-1';
    const { calls } = stubMagicFetch();

    await initMagicLink();

    expect(window.location.hash).toBe('');
    const stored = readStoredAuth();
    expect(stored?.token).toBe('sess-from-magic');
    expect(stored?.account?.email).toBe('magic@example.com');

    const consumeCall = calls.find((c) => c.url.includes('/auth/magic/consume'));
    expect(consumeCall?.init?.body).toContain('tok-magic-1');
  });
});

/**
 * Item #2 του backlog + Codex audit §2: shared-device leak. Το logout πρέπει να
 * είναι ΠΡΑΓΜΑΤΙΚΟ όριο ιδιωτικότητας — όχι μόνο να αλλάζει ενεργό προφίλ, αλλά
 * να ΣΒΗΝΕΙ τα τοπικά δεδομένα του λογαριασμού που αποσυνδέεται (η αλήθεια ζει
 * στον server, ξανακατεβαίνει στο επόμενο login).
 */
describe('logout — shared-device protection', () => {
  function stubLogoutFetch(): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/auth/logout')) return jsonResponse({});
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
  }

  // jsdom's Location δεν επιτρέπει spy/redefine στο reload απευθείας —
  // αντικαθιστούμε ολόκληρο το window.location με ένα ελεγχόμενο stub, μόνο
  // για αυτό το describe block.
  const originalLocation = window.location;

  beforeEach(() => {
    // @ts-expect-error -- jsdom Location, επίτηδες αντικαθίσταται για το test
    delete window.location;
    window.location = { ...originalLocation, reload: vi.fn() } as unknown as Location;
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  it('μεταπηδά σε ΦΡΕΣΚΟ προφίλ ΚΑΙ σβήνει τα τοπικά δεδομένα του λογαριασμού που έφυγε', async () => {
    const accountId = 'account-a-boundlocalprofile';
    setCurrentUserId(accountId);
    await db.workouts.add({
      id: 'w-account-a',
      user_id: accountId,
      started_at: new Date().toISOString(),
      ended_at: new Date().toISOString(),
      duration_seconds: 60,
      notes: null,
      workout_type: null,
      activity_kind: 'strength',
      program_id: null,
      program_day_id: null,
      distance_km: null,
      feel: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      deleted_at: null,
    });

    stubLogoutFetch();
    await logout();

    const afterId = getCurrentUserId();
    expect(afterId).not.toBe(accountId);

    // Το φρέσκο προφίλ είναι κενό.
    const visible = await db.workouts.where('user_id').equals(afterId).count();
    expect(visible).toBe(0);

    // Και το κρίσιμο: τα δεδομένα του λογαριασμού που αποσυνδέθηκε ΔΕΝ μένουν
    // πίσω στη συσκευή — ούτε ορατά, ούτε εξαγώγιμα, ούτε «δωρίσιμα».
    const oldPurged = await db.workouts.where('user_id').equals(accountId).count();
    expect(oldPurged).toBe(0);
  });
});

/**
 * Item (2) round-2: πριν το logout σβήσει τα τοπικά, οι ασυγχρόνιστες αλλαγές
 * πρέπει να φτάνουν στον server — αλλιώς χάνονται οριστικά. Αν δεν προλάβουν
 * (offline), ο χρήστης προειδοποιείται (UnsyncedChangesError) αντί σιωπηλής
 * απώλειας, και μπορεί να επιμείνει με `{ force: true }`.
 */
describe('logout — flush unsynced πριν το purge', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    // @ts-expect-error -- jsdom Location, επίτηδες αντικαθίσταται για το test
    delete window.location;
    window.location = { ...originalLocation, reload: vi.fn() } as unknown as Location;
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  function newWorkout(id: string, userId: string) {
    const ts = new Date().toISOString();
    return {
      id,
      user_id: userId,
      started_at: ts,
      ended_at: ts,
      duration_seconds: 60,
      notes: null,
      workout_type: null,
      activity_kind: 'strength' as const,
      program_id: null,
      program_day_id: null,
      distance_km: null,
      feel: null,
      created_at: ts,
      updated_at: ts,
      deleted_at: null,
    };
  }

  function stubSyncFetch(onPush?: (call: FetchCall) => Response): FetchCall[] {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const call: FetchCall = { url, init };
        calls.push(call);
        if (url.includes('/auth/logout')) return jsonResponse({});
        if (url.includes('/sync/push')) return onPush ? onPush(call) : jsonResponse({ cursor: 1 });
        if (url.includes('/sync/pull'))
          return jsonResponse({ changes: [], cursor: 0, has_more: false });
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    return calls;
  }

  function signIn(accountId: string): void {
    localStorage.setItem(
      'anabasis.auth',
      JSON.stringify({
        token: 'tok-flush',
        account: {
          id: accountId,
          email: 'flush@example.com',
          role: 'user',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      }),
    );
  }

  it('σπρώχνει τις ασυγχρόνιστες αλλαγές ΠΡΙΝ σβήσει τα τοπικά (online)', async () => {
    const accountId = 'account-flush-online';
    setCurrentUserId(accountId);
    signIn(accountId);
    await db.workouts.add(newWorkout('w-flush', accountId));

    const calls = stubSyncFetch();
    await logout();

    const push = calls.find((c) => c.url.includes('/sync/push'));
    expect(push).toBeTruthy();
    // Η εκκρεμής αλλαγή έφυγε στον server ΠΡΙΝ το purge.
    expect(push!.init?.body as string).toContain('w-flush');
    // Και μετά σβήστηκε τοπικά (shared-device privacy διατηρείται).
    expect(await db.workouts.where('user_id').equals(accountId).count()).toBe(0);
  });

  it('offline με εκκρεμείς αλλαγές: throw UnsyncedChangesError, ΔΕΝ σβήνει', async () => {
    const accountId = 'account-flush-offline';
    setCurrentUserId(accountId);
    signIn(accountId);
    await db.workouts.add(newWorkout('w-offline', accountId));

    stubSyncFetch(() => {
      throw new Error('network down');
    });

    await expect(logout()).rejects.toBeInstanceOf(UnsyncedChangesError);
    // Τίποτα δεν σβήστηκε — ο χρήστης μπορεί να ξαναπροσπαθήσει online.
    expect(await db.workouts.where('user_id').equals(accountId).count()).toBe(1);
  });

  it('force: αποσυνδέεται ούτως ή άλλως και σβήνει, ακόμη κι αν το push αποτύχει', async () => {
    const accountId = 'account-flush-force';
    setCurrentUserId(accountId);
    signIn(accountId);
    await db.workouts.add(newWorkout('w-force', accountId));

    stubSyncFetch(() => {
      throw new Error('network down');
    });

    await logout({ force: true });
    expect(await db.workouts.where('user_id').equals(accountId).count()).toBe(0);
  });
});

describe('deleteAccount — server deletion and local isolation', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    // @ts-expect-error -- jsdom Location, επίτηδες αντικαθίσταται για το test
    delete window.location;
    window.location = { ...originalLocation, reload: vi.fn() } as unknown as Location;
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  it('στέλνει bearer + email, καθαρίζει auth, αλλάζει σε φρέσκο προφίλ και σβήνει το τοπικό', async () => {
    const accountId = 'account-to-delete';
    setCurrentUserId(accountId);
    await db.workouts.add({
      id: 'w-account-delete',
      user_id: accountId,
      started_at: new Date().toISOString(),
      ended_at: new Date().toISOString(),
      duration_seconds: 60,
      notes: null,
      workout_type: null,
      activity_kind: 'strength',
      program_id: null,
      program_day_id: null,
      distance_km: null,
      feel: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      deleted_at: null,
    });
    localStorage.setItem(
      'anabasis.auth',
      JSON.stringify({
        token: 'delete-session-token',
        account: {
          id: accountId,
          email: 'delete@example.com',
          role: 'user',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      }),
    );

    const calls: FetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return jsonResponse({});
      }),
    );

    await deleteAccount('delete@example.com');

    const call = calls[0];
    expect(call?.url).toContain('/api/auth/delete_account');
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.body).toBe(JSON.stringify({ confirm_email: 'delete@example.com' }));
    expect((call?.init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer delete-session-token',
    );
    expect(readStoredAuth()).toBeNull();
    expect(getCurrentUserId()).not.toBe(accountId);
    expect(window.location.reload).toHaveBeenCalledOnce();

    // Ο server έσβησε τον λογαριασμό — το τοπικό αντίγραφο φεύγει κι αυτό.
    expect(await db.workouts.where('user_id').equals(accountId).count()).toBe(0);
  });
});
