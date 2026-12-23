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
 * Χωρίς δίκτυο δεν μπορούμε να ρωτήσουμε αν ανανεώθηκε η συνδρομή. Τρεις μέρες,
 * όσες δίνει και ο server σε συνδρομή που ανανεώνεται.
 */
const OFFLINE_GRACE_MS = 3 * DAY_MS;

export function hasAccess(account: Account, now = Date.now()): boolean {
  const access = account.access;
  // Σύνδεση από παλιότερη έκδοση: θα απαντήσει ο server στο επόμενο /me.
  if (!access) return true;
  if (!access.allowed) return false;
  return access.until == null || now < Date.parse(access.until) + OFFLINE_GRACE_MS;
}

/** Ολόκληρες μέρες δοκιμής που μένουν (1 = σήμερα)· null όταν δεν είναι σε δοκιμή. */
export function trialDaysLeft(account: Account, now = Date.now()): number | null {
  const access = account.access;
  if (access?.level !== 'trial' || !access.until) return null;
  return Math.max(1, Math.ceil((Date.parse(access.until) - now) / DAY_MS));
}
