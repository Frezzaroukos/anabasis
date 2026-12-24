/**
 * Συγχώνευση ξένων rows (sync pull, επαναφορά αντιγράφου) στην τοπική βάση.
 *
 * Τέσσερις πίνακες έχουν ΔΕΥΤΕΡΟ μοναδικό index πέρα από το `id`. Δύο συσκευές
 * φτιάχνουν ανεξάρτητα γραμμή για το ίδιο πράγμα (π.χ. μέτρηση της ίδιας μέρας)
 * με διαφορετικό id· ένα τυφλό `bulkPut` σπάει το index, ακυρώνει ολόκληρη τη
 * transaction και το sync (ή η επαναφορά) δεν προχωρά ποτέ. Εδώ κρατιέται ένας
 * νικητής, ίδιος σε κάθε συσκευή.
 */
import type { Table } from 'dexie';
import { canonicalBuiltin } from './builtins';
import { settingsWin, toCanonicalSettings } from './rowIdentity';
import { hasId, readRow } from './rowShape';

export type AnyRow = Record<string, unknown>;
export type AnyTable = Table<AnyRow, string>;

/** Milliseconds since epoch. Invalid or empty timestamps sort as 0. */
export function updatedAtMs(value: unknown): number {
  const ms = new Date(String(value ?? '')).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export function incomingWins(incoming: AnyRow, existing: AnyRow): boolean {
  const iTime = updatedAtMs(incoming.updated_at);
  const eTime = updatedAtMs(existing.updated_at);
  // Compare instants, not the raw ISO text. Equal time keeps the smaller id
  // only when the ids differ; the same id is a tie and the local row stays.
  if (iTime !== eTime) return iTime > eTime;
  return String(incoming.id) < String(existing.id);
}

const TWIN_FINDER: Record<string, (t: AnyTable, r: AnyRow) => Promise<AnyRow | undefined>> = {
  user_skill_progress: (t, r) =>
    t.where('[user_id+skill_id]').equals([r.user_id, r.skill_id] as [string, string]).first(),
  body_metrics: (t, r) =>
    t.where('[user_id+date]').equals([r.user_id, r.date] as [string, string]).first(),
  activities: (t, r) => t.where('key').equals(r.key as string).first(),
};

export interface MergeStats {
  /** δεν υπήρχε εδώ */
  added: number;
  /** αντικατέστησε παλιότερη τοπική γραμμή */
  updated: number;
  /** η τοπική ήταν νεότερη ή ίδια */
  skipped: number;
  /** της λείπει κάτι που χρειάζονται οι σελίδες */
  broken: number;
}

/**
 * Μια διαγραφή ισχύει κι όταν η γραμμή της δεν διαβάζεται: αλλιώς ό,τι έσβησε ο χρήστης
 * θα έμενε στις άλλες συσκευές. Από αυτήν κρατάμε μόνο το πότε.
 */
function deletionOf(foreign: AnyRow, local: AnyRow): AnyRow | null {
  const { deleted_at, updated_at } = foreign;
  if (typeof deleted_at !== 'string' || typeof updated_at !== 'string') return null;
  return { ...local, deleted_at, updated_at };
}

/**
 * Γράφει ό,τι από τα `foreign` κερδίζει το τοπικό. Πρέπει να τρέχει μέσα σε
 * transaction που καλύπτει τον πίνακα.
 */
export async function mergeRows(
  name: string,
  table: AnyTable,
  foreign: AnyRow[],
): Promise<MergeStats> {
  const stats: MergeStats = { added: 0, updated: 0, skipped: 0, broken: 0 };
  if (foreign.length === 0) return stats;
  if (name === 'app_settings') return mergeSettings(table, foreign);

  // Ένα bulkGet αντί για ένα get ανά row: το πρώτο pull σε νέα συσκευή
  // φέρνει χιλιάδες σετ.
  const lookup = foreign.filter(hasId).map((row) => row.id);
  const found = await table.bulkGet(lookup);
  const local = new Map<string, AnyRow>();
  lookup.forEach((id, i) => {
    const row = found[i];
    if (row) local.set(id, row);
  });

  const winning: AnyRow[] = [];
  for (const row of foreign) {
    const existing = hasId(row) ? local.get(row.id) : undefined;
    const readable = readRow(name, row) ?? (existing ? deletionOf(row, existing) : null);
    if (!readable) {
      stats.broken += 1;
      continue;
    }
    const incoming = canonicalBuiltin(name, readable);
    if (existing && !incomingWins(incoming, existing)) stats.skipped += 1;
    else winning.push(incoming);
  }

  const findTwin = TWIN_FINDER[name];
  if (!findTwin) {
    if (winning.length > 0) await table.bulkPut(winning);
    stats.updated = winning.filter((r) => local.has(String(r.id))).length;
    stats.added = winning.length - stats.updated;
    return stats;
  }

  for (const incoming of winning) {
    const twin = await findTwin(table, incoming);
    const otherTwin = twin && twin.id !== incoming.id ? twin : undefined;
    if (otherTwin) {
      // Άλλο id, ίδιο μοναδικό κλειδί: μένει μόνο ο νικητής. Τα builtin της
      // εφαρμογής (user_id === null) δεν αντικαθίστανται ποτέ από ξένη γραμμή.
      if (otherTwin.user_id === null || !incomingWins(incoming, otherTwin)) {
        stats.skipped += 1;
        continue;
      }
      await table.delete(String(otherTwin.id));
    }
    await table.put(incoming);
    if (otherTwin || local.has(String(incoming.id))) stats.updated += 1;
    else stats.added += 1;
  }
  return stats;
}

/** Μία γραμμή ρυθμίσεων ανά χρήστη, πάντα με το σταθερό id. Βλ. rowIdentity. */
async function mergeSettings(table: AnyTable, rows: AnyRow[]): Promise<MergeStats> {
  const stats: MergeStats = { added: 0, updated: 0, skipped: 0, broken: 0 };
  for (const row of rows) {
    const incoming = readRow('app_settings', row);
    if (!incoming) {
      stats.broken += 1;
      continue;
    }
    const existing = await table.where('user_id').equals(String(incoming.user_id)).first();
    if (existing && !settingsWin(incoming, existing)) {
      stats.skipped += 1;
      continue;
    }
    if (existing) await table.delete(String(existing.id));
    await table.put(toCanonicalSettings(incoming));
    if (existing) stats.updated += 1;
    else stats.added += 1;
  }
  return stats;
}
