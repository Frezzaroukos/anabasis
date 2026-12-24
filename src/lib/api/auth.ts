/**
 * Είσοδος, έξοδος και διαγραφή λογαριασμού — μαζί με ό,τι σημαίνουν για τα
 * δεδομένα της συσκευής. Ποιος είναι συνδεδεμένος: session.ts.
 */

import {
  api,
  clearStoredAuth,
  PLAN_REQUIRED_EVENT,
  readStoredAuth,
  updateStoredAccount,
} from './client';
import { createProfile } from '../db/queries';
import { isAccountProfile, markAccountProfile } from '../db/accountProfiles';
import {
  closeProfile,
  deleteProfile,
  migrateProfileUserId,
  reopenProfile,
} from '../db/profileData';
import { db } from '../db/schema';
import { trustSyncedRecords } from '../db/prDatesMigration';
import { getCurrentUserId, initSession, setCurrentUserId } from '../db/session';
import { countPendingChanges, flushUnsynced, fullResync } from '../sync';
import { resetCursors } from '../sync/cursors';
import { clearPersonalStorage } from '../personalStorage';
import { TERMS_DATE } from '../terms';
import type { Account, Proof, SignInResponse } from './types';

/**
 * Πετιέται όταν ένα logout/deleteAccount θα έσβηνε τοπικές αλλαγές που ΔΕΝ
 * πρόλαβαν να συγχρονιστούν (π.χ. offline). Το UI προειδοποιεί και προσφέρει
 * «logout ούτως ή άλλως» → ξανακαλεί με `{ force: true }`.
 */
export class UnsyncedChangesError extends Error {
  constructor(public readonly pending: number) {
    super(`${pending} unsynced change(s) would be lost`);
    this.name = 'UnsyncedChangesError';
  }
}

type SyncOrder = 'push-first' | 'pull-first';

/**
 * Ανοίγει στη συσκευή το προφίλ του λογαριασμού. Επιστρέφει true όταν ήταν
 * ανοιχτό κάποιο άλλο, οπότε χρειάζεται πλήρες sync.
 *
 * Δεδομένα επισκέπτη περνούν στον λογαριασμό. Δεδομένα ΑΛΛΟΥ λογαριασμού (η
 * σύνδεσή του έληξε χωρίς αποσύνδεση) ποτέ: φεύγουν από τη συσκευή αν τα έχει
 * ήδη το cloud, αλλιώς μένουν στην άκρη μέχρι να ξαναμπεί εκείνος.
 */
async function openAccountProfile(accountId: string, order: SyncOrder): Promise<boolean> {
  const open = async () => {
    initSession(); // Μπορεί να πρόλαβε άλλο tab όσο περιμέναμε.
    const localId = getCurrentUserId();
    if (localId !== accountId) {
      if (isAccountProfile(localId)) {
        const pending = await countPendingChanges();
        const known = await db.users.get(accountId);
        setCurrentUserId(known ? accountId : (await createProfile('')).id);
        if (pending === 0) await deleteProfile(localId);
        else await closeProfile(localId);
      }
      resetCursors();
      await migrateProfileUserId(getCurrentUserId(), accountId, {
        intoExisting: order === 'pull-first',
      });
      await reopenProfile(accountId);
    }
    markAccountProfile(accountId);
    return localId !== accountId;
  };
  // Ένα tab τη φορά: η είσοδος στο ένα ξαναφορτώνει και τα υπόλοιπα, που θα
  // ξεκινούσαν την ίδια μετακίνηση πάνω στα ίδια δεδομένα.
  return navigator.locks ? navigator.locks.request('anabasis.profile', open) : open();
}

async function syncAccountProfile(accountId: string, order: SyncOrder): Promise<void> {
  await fullResync(order);
  if (order === 'pull-first') await trustSyncedRecords(accountId);
}

/**
 * Στην εκκίνηση, συνδεδεμένος χρήστης = ανοιχτό το δικό του προφίλ. Αποκλίνει
 * όταν καθαρίστηκε μέρος του storage, όταν κόπηκε στη μέση μια είσοδος, ή όταν η
 * παλιά σελίδα «Προφίλ συσκευής» είχε αφήσει ανοιχτό άλλο τοπικό προφίλ.
 *
 * Επιστρέφει το πλήρες sync που ξεκίνησε, αν χρειάστηκε.
 */
export async function resumeAccount(account: Account): Promise<{ synced?: Promise<void> }> {
  const moved = await openAccountProfile(account.id, 'pull-first');
  return moved ? { synced: syncAccountProfile(account.id, 'pull-first') } : {};
}

/** Κοινό τέλος κάθε εισόδου: ανοίγει το προφίλ του λογαριασμού και συγχρονίζεται. */
async function enter(res: SignInResponse): Promise<SignInResponse> {
  // Νέος λογαριασμός: ό,τι υπάρχει στη συσκευή είναι η αλήθεια. Παλιός: προηγείται
  // ό,τι έχει ο server, όχι οι προεπιλογές μιας άδειας συσκευής.
  const order = res.is_new ? 'push-first' : 'pull-first';
  await openAccountProfile(res.account.id, order);
  await syncAccountProfile(res.account.id, order);
  return res;
}

export async function signInWithCode(
  email: string,
  code: string,
  requestId: string,
): Promise<SignInResponse> {
  return enter(await api.emailVerify(email, code, requestId));
}

export async function finishGoogleSignIn(): Promise<SignInResponse> {
  return enter(await api.googleExchange());
}

export async function login(email: string, password: string): Promise<SignInResponse> {
  return enter(await api.login(email, password));
}

export async function signup(email: string, password: string): Promise<SignInResponse> {
  return enter(await api.signup(email, password));
}

/**
 * Αποσύνδεση = άδεια συσκευή. Αν τα δεδομένα έμεναν, θα τα έβλεπε ο επόμενος που
 * τη χρησιμοποιεί, ή θα περνούσαν στον δικό του λογαριασμό. Το cloud τα έχει όλα,
 * οπότε πρώτα στέλνεται ό,τι εκκρεμεί. Αν δεν φτάσει (χωρίς δίκτυο, ληγμένη
 * συνδρομή), πετά `UnsyncedChangesError` και αποφασίζει ο χρήστης με `force`.
 */
export async function logout(opts: { force?: boolean } = {}): Promise<void> {
  const pending = await flushUnsynced();
  if (pending > 0 && !opts.force) throw new UnsyncedChangesError(pending);
  try {
    await api.logout();
  } catch {
    /* χωρίς δίκτυο η σύνδεση μένει στον server ώσπου να λήξει· η συσκευή αδειάζει */
  }
  await leaveDevice();
}

/** Ο server σβήνει τα πάντα, άρα φεύγει και το αντίγραφο αυτής της συσκευής. */
export async function deleteAccount(confirmEmail: string, proof: Proof): Promise<void> {
  await api.deleteAccount(confirmEmail, proof);
  await leaveDevice();
}

/**
 * Φρέσκο προφίλ πρώτα, μετά σβήσιμο: η συσκευή έχει πάντα έγκυρο ανοιχτό προφίλ.
 * Στο τέλος νέο φόρτωμα, γιατί τα liveQueries παρακολουθούν πίνακες και όχι ποιο
 * προφίλ είναι ανοιχτό.
 */
async function leaveDevice(): Promise<void> {
  const previous = getCurrentUserId();
  setCurrentUserId((await createProfile('')).id);
  try {
    await deleteProfile(previous);
  } catch (err) {
    console.warn('[auth] local purge failed', err);
  }
  resetCursors();
  clearPersonalStorage();
  clearStoredAuth();
  window.location.assign('/login');
}

/** Ξαναδιαβάζει τον λογαριασμό: πρόσβαση, συνδρομή, ρόλος, κωδικός. */
export async function refreshAccount(): Promise<Account> {
  const token = readStoredAuth()?.token;
  const account = await api.me();
  // Αν όσο ρωτούσαμε έγινε έξοδος ή άλλη είσοδος, η απάντηση αφορά τον προηγούμενο.
  if (readStoredAuth()?.token === token) updateStoredAccount(account);
  return account;
}

export async function agreeToTerms(): Promise<void> {
  updateStoredAccount(await api.agree(TERMS_DATE));
}

export async function redeemCode(code: string): Promise<Account> {
  const account = await api.redeemCode(code);
  updateStoredAccount(account);
  return account;
}

const REFRESH_MIN_GAP_MS = 10_000;

/** Ο server αρνήθηκε ένα αίτημα και το /me δεν απαντά: ισχύει ό,τι είπε εκείνος. */
function endStoredAccess(token: string | undefined): void {
  const auth = readStoredAuth();
  if (!auth || auth.token !== token) return;
  const until = auth.account.access?.until ?? null;
  updateStoredAccount({ ...auth.account, access: { allowed: false, level: 'expired', until } });
}

/**
 * Ρωτά τον server για την πρόσβαση στην εκκίνηση, σε κάθε επιστροφή στην
 * εφαρμογή ή στο δίκτυο, και όταν ένα αίτημα απαντηθεί με 402.
 */
export function watchSession(): () => void {
  const stored = readStoredAuth();
  // Σύνδεση από έκδοση που δεν έγραφε πότε απάντησε ο server: μετράμε από τώρα.
  if (stored && stored.account.checked_at === undefined) updateStoredAccount(stored.account);

  let lastRefresh = 0;
  const refresh = async (force = false) => {
    const t = Date.now();
    if (!readStoredAuth() || (!force && t - lastRefresh < REFRESH_MIN_GAP_MS)) return;
    lastRefresh = t;
    try {
      await refreshAccount();
    } catch (err) {
      lastRefresh = 0; // Χωρίς δίκτυο: ξαναδοκίμασε στην επόμενη ευκαιρία.
      throw err;
    }
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') refresh().catch(() => {});
  };
  const onOnline = () => void refresh().catch(() => {});
  const onPlanRequired = () => {
    const token = readStoredAuth()?.token;
    refresh(true).catch(() => endStoredAccess(token));
  };

  refresh(true).catch(() => {});
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener(PLAN_REQUIRED_EVENT, onPlanRequired);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    window.removeEventListener(PLAN_REQUIRED_EVENT, onPlanRequired);
  };
}
