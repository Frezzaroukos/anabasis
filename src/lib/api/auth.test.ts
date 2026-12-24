import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage, FakeServer } from '../../test/fakeServer';
import { db, queries } from '../db';
import { bootstrapDB } from '../db/bootstrap';
import { getCurrentUserId, resetSession, setCurrentUserId } from '../db/session';
import {
  deleteAccount,
  finishGoogleSignIn,
  logout,
  refreshAccount,
  resumeAccount,
  signInWithCode,
  UnsyncedChangesError,
  watchSession,
} from './auth';
import {
  api,
  AUTH_CHANGED_EVENT,
  NetworkError,
  PLAN_REQUIRED_EVENT,
  readStoredAuth,
  updateStoredAccount,
} from './client';
import { accessState } from './session';
import { syncNow } from '../sync';

const EMAIL = 'user@example.com';
const EXPIRED = { allowed: false, level: 'expired', until: '2026-01-01T00:00:00.000Z' } as const;

let server: FakeServer;
const originalLocation = window.location;

beforeEach(async () => {
  server = new FakeServer();
  server.install();
  // @ts-expect-error -- η έξοδος φορτώνει νέα σελίδα· το jsdom δεν το υποστηρίζει
  delete window.location;
  window.location = { ...originalLocation, assign: vi.fn() } as unknown as Location;
  await Promise.all(db.tables.map((t) => t.clear()));
  vi.stubGlobal('localStorage', createMemoryStorage());
  resetSession();
  await bootstrapDB();
});

afterEach(() => {
  window.location = originalLocation;
  vi.unstubAllGlobals();
});

async function signIn(email = EMAIL) {
  const { request_id } = await api.emailStart(email, 'el');
  return signInWithCode(email, '123456', request_id);
}

const localWorkouts = (userId: string) => db.workouts.where('user_id').equals(userId).count();

describe('είσοδος με κωδικό στο email', () => {
  it('φτιάχνει λογαριασμό και του δίνει ό,τι υπήρχε στη συσκευή', async () => {
    await queries.startWorkout('strength');

    const { is_new, account } = await signIn();

    expect(is_new).toBe(true);
    expect(getCurrentUserId()).toBe(account.id);
    expect(readStoredAuth()?.account.email).toBe(EMAIL);
    expect(server.live(account.id, 'workouts')).toHaveLength(1);
  });

  it('σε υπάρχοντα λογαριασμό φέρνει τα δεδομένα του', async () => {
    const existing = server.addAccount('acc-existing', EMAIL);
    const at = '2026-12-01T10:00:00.000Z';
    server.seed(existing.id, 'exercises', {
      id: 'ex-1',
      user_id: existing.id,
      name: 'Ring row',
      created_at: at,
      updated_at: at,
      deleted_at: null,
    });

    const { is_new } = await signIn();

    expect(is_new).toBe(false);
    expect((await db.exercises.get('ex-1'))?.name).toBe('Ring row');
  });

  it('με λάθος κωδικό δεν αλλάζει τίποτα στη συσκευή', async () => {
    const before = getCurrentUserId();
    await api.emailStart(EMAIL, 'el');

    await expect(signInWithCode(EMAIL, '000000', `ask-${EMAIL}`)).rejects.toMatchObject({ code: 'wrong_code' });

    expect(readStoredAuth()).toBeNull();
    expect(getCurrentUserId()).toBe(before);
  });

  it('δεν παραδίδει σε νέο χρήστη ό,τι άφησε στη συσκευή κάποιος άλλος', async () => {
    const first = await signIn('first@example.com');
    await queries.startWorkout('strength');
    // Η σύνδεση του πρώτου έληξε χωρίς αποσύνδεση: τα δεδομένα του είναι ακόμα εδώ.
    localStorage.removeItem('anabasis.auth');

    const second = await signIn('second@example.com');

    expect(server.all(second.account.id, 'workouts')).toHaveLength(0);
    expect(await localWorkouts(second.account.id)).toBe(0);
    // Δεν είχαν προλάβει να ανέβουν, άρα μένουν στην άκρη για τον πρώτο.
    expect(await localWorkouts(first.account.id)).toBe(1);
  });

  it('ούτε με εξαγωγή όλης της συσκευής· ο πρώτος τα βρίσκει όταν ξαναμπεί', async () => {
    const first = await signIn('first@example.com');
    const workout = await queries.startWorkout('strength');
    await queries.addSet({
      workout_id: workout.id,
      exercise_id: 'ex-1',
      weight_kg: 62.5,
      bodyweight_kg: null,
      reps: 5,
      hold_seconds: null,
    });
    localStorage.removeItem('anabasis.auth');

    const second = await signIn('second@example.com');
    const own = await queries.startWorkout('run');

    expect(await queries.exportableProfiles()).toEqual([second.account.id]);
    const { data } = JSON.parse(await queries.exportAll());
    expect(data.users.map((row: { id: string }) => row.id)).toEqual([second.account.id]);
    expect(data.workouts.map((row: { id: string }) => row.id)).toEqual([own.id]);
    expect(data.sets).toEqual([]);

    localStorage.removeItem('anabasis.auth');
    await signIn('first@example.com');
    expect(server.live(first.account.id, 'sets')).toMatchObject([{ weight_kg: 62.5 }]);
  });
});

describe('είσοδος με Google', () => {
  it('ανταλλάσσει το cookie με σύνδεση', async () => {
    server.googleEmail = EMAIL;
    const { account } = await finishGoogleSignIn();
    expect(readStoredAuth()?.account.id).toBe(account.id);
    expect(getCurrentUserId()).toBe(account.id);
  });

  it('χωρίς cookie δεν μπαίνει κανείς', async () => {
    await expect(finishGoogleSignIn()).rejects.toMatchObject({ code: 'invalid_state' });
    expect(readStoredAuth()).toBeNull();
  });
});

describe('resumeAccount', () => {
  it('ξαναβρίσκει το προφίλ του λογαριασμού όταν χάθηκε ποιο ήταν ανοιχτό', async () => {
    const { account } = await signIn();
    await queries.startWorkout('strength');
    setCurrentUserId((await queries.createProfile('άλλο')).id);

    const { synced } = await resumeAccount(account);
    await synced;

    expect(getCurrentUserId()).toBe(account.id);
    expect(await localWorkouts(account.id)).toBe(1);
  });

  it('δεν κάνει τίποτα όταν είναι ήδη ανοιχτό', async () => {
    const { account } = await signIn();
    expect(await resumeAccount(account)).toEqual({});
  });
});

describe('αποσύνδεση', () => {
  it('στέλνει ό,τι εκκρεμεί και μετά αδειάζει τη συσκευή', async () => {
    const { account } = await signIn();
    await queries.startWorkout('strength');
    localStorage.setItem('anabasis.onboarded', '1');
    const changed = vi.fn();
    window.addEventListener(AUTH_CHANGED_EVENT, changed);

    await logout();
    window.removeEventListener(AUTH_CHANGED_EVENT, changed);

    expect(server.live(account.id, 'workouts')).toHaveLength(1);
    expect(await localWorkouts(account.id)).toBe(0);
    expect(getCurrentUserId()).not.toBe(account.id);
    expect(readStoredAuth()).toBeNull();
    expect(localStorage.getItem('anabasis.onboarded')).toBeNull();
    expect(window.location.assign).toHaveBeenCalledWith('/login');
    // Η σελίδα που φεύγει δεν ξαναστήνεται ως «αποσυνδεδεμένη».
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([
    ['χωρίς δίκτυο', () => void (server.offline = true)],
    ['με ληγμένη συνδρομή', (id: string) => server.setAccess(id, EXPIRED)],
  ])('%s σταματά και προειδοποιεί αντί να χάσει προπονήσεις', async (_, block) => {
    const { account } = await signIn();
    await queries.startWorkout('strength');
    block(account.id);

    await expect(logout()).rejects.toBeInstanceOf(UnsyncedChangesError);
    expect(await localWorkouts(account.id)).toBe(1);
    expect(readStoredAuth()).not.toBeNull();

    await logout({ force: true });
    expect(await localWorkouts(account.id)).toBe(0);
    expect(readStoredAuth()).toBeNull();
  });
});

describe('διαγραφή λογαριασμού', () => {
  it('σβήνει και το αντίγραφο της συσκευής', async () => {
    const { account } = await signIn();
    await queries.startWorkout('strength');

    await deleteAccount(EMAIL, { password: 'x' });

    expect(server.accounts.has(account.id)).toBe(false);
    expect(await localWorkouts(account.id)).toBe(0);
    expect(readStoredAuth()).toBeNull();
  });

  it('με λάθος email δεν σβήνει τίποτα', async () => {
    const { account } = await signIn();
    await queries.startWorkout('strength');

    await expect(deleteAccount('other@example.com', { password: 'x' })).rejects.toMatchObject({
      code: 'confirmation_mismatch',
    });

    expect(server.accounts.has(account.id)).toBe(true);
    expect(await localWorkouts(account.id)).toBe(1);
    expect(readStoredAuth()).not.toBeNull();
  });
});

describe('έλεγχος πρόσβασης', () => {
  it('φέρνει την απόφαση του server', async () => {
    const { account } = await signIn();
    server.setAccess(account.id, EXPIRED);
    await refreshAccount();
    expect(readStoredAuth()?.account.access).toEqual(EXPIRED);
  });

  it('ένα 402 αρκεί για να ξαναρωτήσει', async () => {
    const { account } = await signIn();
    const stop = watchSession();
    await vi.waitFor(() => expect(readStoredAuth()?.account.access?.allowed).toBe(true));

    server.setAccess(account.id, EXPIRED);
    window.dispatchEvent(new Event(PLAN_REQUIRED_EVENT));

    await vi.waitFor(() => expect(readStoredAuth()?.account.access?.allowed).toBe(false));
    stop();
  });

  it('ένα 402 δείχνει τα πλάνα κι όταν το /me δεν απαντά ποτέ', async () => {
    const { account } = await signIn();
    const me = vi.spyOn(api, 'me').mockRejectedValue(new NetworkError('blocked'));
    const stop = watchSession();

    // Χωρίς δίκτυο ο ίδιος άνθρωπος συνεχίζει.
    await vi.waitFor(() => expect(me).toHaveBeenCalled());
    expect(accessState(readStoredAuth()!.account)).toBe('yes');

    server.setAccess(account.id, EXPIRED);
    await queries.startWorkout('strength');
    await syncNow();
    await vi.waitFor(() => expect(accessState(readStoredAuth()!.account)).toBe('no'));

    // Μόλις απαντήσει, ισχύει ό,τι λέει.
    me.mockRestore();
    server.setAccess(account.id, { allowed: true, level: 'lifetime', until: null });
    await refreshAccount();
    expect(accessState(readStoredAuth()!.account)).toBe('yes');
    stop();
  });

  it('θυμάται πότε απάντησε ο server, όχι πότε άλλαξε κάτι τοπικά', async () => {
    await signIn();
    const seen = readStoredAuth()!.account.checked_at!;
    expect(Date.now() - seen).toBeLessThan(5000);
    vi.spyOn(Date, 'now').mockReturnValue(seen + 60_000);
    updateStoredAccount({ ...readStoredAuth()!.account, username: 'niki' });
    expect(readStoredAuth()!.account).toMatchObject({ username: 'niki', checked_at: seen });
    await refreshAccount();
    expect(readStoredAuth()!.account.checked_at).toBe(seen + 60_000);
    vi.mocked(Date.now).mockRestore();
  });

  it('απάντηση που φτάνει μετά την έξοδο δεν ξανασυνδέει τον προηγούμενο', async () => {
    await signIn();
    const answer = refreshAccount();
    localStorage.removeItem('anabasis.auth');
    await answer;
    expect(readStoredAuth()).toBeNull();
  });

  it('σύνδεση που ακυρώθηκε από άλλη συσκευή κλείνει και εδώ', async () => {
    const { account } = await signIn();
    server.expireSessions(account.id);
    await expect(refreshAccount()).rejects.toMatchObject({ status: 401 });
    expect(readStoredAuth()).toBeNull();
    // Τα δεδομένα μένουν: δεν ήταν αποσύνδεση, και θα ξαναμπεί.
    expect(getCurrentUserId()).toBe(account.id);
  });
});
