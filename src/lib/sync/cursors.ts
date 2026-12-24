/**
 * Πού έχει φτάσει το sync αυτής της συσκευής (localStorage).
 *
 * Ξεχωριστά από το engine, ώστε κώδικας της βάσης (π.χ. επαναφορά αντιγράφου)
 * να μπορεί να ζητήσει πλήρες push χωρίς κυκλικό import.
 */
import type { HeldRow } from './batches';

const SYNC_STORAGE_KEY = 'anabasis.sync';

export interface SyncCursors {
  pullCursor: number;
  lastPushAt: string | null;
  lastSyncAt: string | null;
  /** Ταυτότητα της server βάσης — αν αλλάξει (restore/recreate), οι cursors μας δεν ισχύουν. */
  epoch: string | null;
  /** Ποια έκδοση του push-set έχει ήδη σταλεί από ΑΥΤΗ τη συσκευή. */
  pushSchemaVersion: number;
  /** Στοιχεία που ο server δεν δέχεται γιατί είναι πολύ μεγάλα· μένουν μόνο εδώ. */
  held: HeldRow[];
}

const DEFAULT_CURSORS: SyncCursors = {
  pullCursor: 0,
  lastPushAt: null,
  lastSyncAt: null,
  epoch: null,
  pushSchemaVersion: 0,
  held: [],
};

function safeLocalStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readCursors(): SyncCursors {
  try {
    const raw = safeLocalStorage()?.getItem(SYNC_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CURSORS };
    return { ...DEFAULT_CURSORS, ...(JSON.parse(raw) as Partial<SyncCursors>) };
  } catch {
    return { ...DEFAULT_CURSORS };
  }
}

export function writeCursors(patch: Partial<SyncCursors>): SyncCursors {
  const next = { ...readCursors(), ...patch };
  try {
    safeLocalStorage()?.setItem(SYNC_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  return next;
}

/** Άλλος λογαριασμός στη συσκευή: οι θέσεις του προηγούμενου δεν σημαίνουν τίποτα. */
export function resetCursors(): void {
  try {
    safeLocalStorage()?.removeItem(SYNC_STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

/**
 * Το επόμενο push στέλνει τα ΠΑΝΤΑ. Χρειάζεται όταν μπαίνουν στη βάση γραμμές με
 * παλιό `updated_at` (επαναφορά αντιγράφου): το κανονικό push κοιτά μόνο ό,τι
 * άλλαξε μετά το προηγούμενο, οπότε δεν θα έφευγαν ποτέ — και το logout, που
 * ρωτά «εκκρεμεί κάτι;» με το ίδιο κριτήριο, θα τις έσβηνε οριστικά.
 */
export function requestFullPush(): void {
  if (readCursors().lastPushAt != null) writeCursors({ lastPushAt: null });
}
