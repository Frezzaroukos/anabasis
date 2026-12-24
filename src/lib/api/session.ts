/**
 * Ποιος είναι συνδεδεμένος και αν μπορεί να χρησιμοποιεί την εφαρμογή.
 *
 * Το χρειάζεται το πρώτο paint, γι' αυτό δεν φορτώνει βάση ή sync· οι ενέργειες
 * (είσοδος, έξοδος, διαγραφή) ζουν στο auth.ts.
 */

import { useSyncExternalStore } from 'react';
import { AUTH_CHANGED_EVENT, AUTH_STORAGE_KEY, readStoredAuth, type StoredAuth } from './client';
import type { Account } from './types';

let state: StoredAuth | null = readStoredAuth();
const listeners = new Set<() => void>();

function reread(): void {
  state = readStoredAuth();
  for (const listener of listeners) listener();
}

if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_CHANGED_EVENT, reread);
  // Αλλαγή από άλλο tab. Με άλλο λογαριασμό χρειάζεται νέα εκκίνηση: αυτή η σελίδα
  // θα συνέχιζε να γράφει στα δεδομένα του προηγούμενου.
  window.addEventListener('storage', (event) => {
    if (event.key !== AUTH_STORAGE_KEY) return;
    if (readStoredAuth()?.account.id === state?.account.id) reread();
    else window.location.reload();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): StoredAuth | null {
  return state;
}

export function useAccount(): Account | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)?.account ?? null;
}

export function isLoggedIn(): boolean {
  return readStoredAuth() != null;
}

const DAY_MS = 86_400_000;

/**
 * Χωρίς δίκτυο δεν ξέρουμε αν ανανεώθηκε η συνδρομή. Όποιος πληρώνει κάθε μήνα δεν μένει
 * έξω επειδή η χρέωση έπεσε σε διακοπές χωρίς σήμα· οι υπόλοιποι έχουν τις μέρες που δίνει
 * και ο server.
 */
const RENEWING_GRACE_MS = 30 * DAY_MS;
const GRACE_MS = 3 * DAY_MS;
/** Χωρίς ημερομηνία λήξης (`open`), η συσκευή ξαναρωτά τουλάχιστον τόσο συχνά. */
const MAX_SILENCE_MS = 30 * DAY_MS;

/** `ask`: δεν το ξέρουμε πια, πρέπει να απαντήσει ο server. */
export type AccessState = 'yes' | 'no' | 'ask';

function renews({ subscription }: Account): boolean {
  if (!subscription || subscription.cancel_at_period_end) return false;
  return subscription.status === 'active' || subscription.status === 'trialing';
}

/** Η ώρα του server: η δική του όταν απάντησε, και όσος χρόνος πέρασε από τότε εδώ. */
function serverNow({ server_time, checked_at }: Account, now: number): number {
  const then = Date.parse(server_time ?? '');
  return Number.isNaN(then) || checked_at === undefined ? now : then + (now - checked_at);
}

export function accessState(account: Account, now = Date.now()): AccessState {
  const { access, checked_at } = account;
  if (access && !access.allowed) return 'no';
  if (access?.level === 'lifetime' || access?.level === 'admin') return 'yes';
  // Μόλις απάντησε ναι: το ρολόι του κινητού μπορεί να είναι μέρες λάθος.
  const silence = checked_at === undefined ? null : now - checked_at;
  if (silence !== null && silence < DAY_MS) return 'yes';
  if (!access?.until) return silence === null || silence < MAX_SILENCE_MS ? 'yes' : 'ask';
  const grace = access.level === 'pro' && renews(account) ? RENEWING_GRACE_MS : GRACE_MS;
  return serverNow(account, now) < Date.parse(access.until) + grace ? 'yes' : 'ask';
}

export function hasAccess(account: Account, now = Date.now()): boolean {
  return accessState(account, now) === 'yes';
}

/** Ολόκληρες μέρες δοκιμής που μένουν (1 = σήμερα)· null όταν δεν είναι σε δοκιμή. */
export function trialDaysLeft(account: Account, now = Date.now()): number | null {
  const access = account.access;
  if (access?.level !== 'trial' || !access.until) return null;
  return Math.max(1, Math.ceil((Date.parse(access.until) - serverNow(account, now)) / DAY_MS));
}
