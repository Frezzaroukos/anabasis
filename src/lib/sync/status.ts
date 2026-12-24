/**
 * Τι ξέρει ο χρήστης για τον συγχρονισμό. Χωριστά από το engine, γιατί το διαβάζει το
 * κέλυφος της εφαρμογής, που δεν πρέπει να φορτώνει τη βάση για το πρώτο paint.
 */
import { useSyncExternalStore } from 'react';
import { readCursors } from './cursors';
import type { HeldRow } from './batches';

export type SyncStateValue =
  | 'idle'
  | 'syncing'
  | 'error'
  | 'offline'
  | 'signed-out'
  /** Συγχρονίστηκαν όλα εκτός από τα `held`. */
  | 'partial'
  /** Ο λογαριασμός γέμισε: ό,τι καινούριο γράφεται μένει στη συσκευή. */
  | 'full';

export interface SyncStatus {
  state: SyncStateValue;
  lastSyncAt: string | null;
  /** Όσα δεν χωράνε να ανέβουν. */
  held: HeldRow[];
}

const { lastSyncAt, held } = readCursors();
let status: SyncStatus = { state: 'signed-out', lastSyncAt, held };
const listeners = new Set<() => void>();

export function setStatus(patch: Partial<SyncStatus>): void {
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Τρέχει μετά από κάθε επιτυχημένο συγχρονισμό. Επιστρέφει πώς σταματά. */
export function onSynced(listener: () => void): () => void {
  let last = status.lastSyncAt;
  return subscribe(() => {
    if (status.state === 'syncing' || status.lastSyncAt === last) return;
    last = status.lastSyncAt;
    listener();
  });
}

const getStatus = () => status;

/** { state, lastSyncAt, held } — reactive, για την κάρτα λογαριασμού και το SyncNotice. */
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, getStatus, getStatus);
}
