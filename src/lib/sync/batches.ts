/**
 * Τι χωράει σε κάθε αίτημα του push, και τι γίνεται με ό,τι δεν χωράει ποτέ.
 *
 * Μία γραμμή που δεν δέχεται ο server απορρίπτει ολόκληρο το αίτημα, και το push τρέχει
 * πριν από το pull: χωρίς αυτόν τον έλεγχο η συσκευή σταματούσε να συγχρονίζει για πάντα.
 */
import { ApiError, type SyncChange } from '../api/client';
import { hasId } from '../db/rowShape';
import type { AnyRow } from '../db/uniqueMerge';

/** Τα όρια του server είναι 5000 γραμμές και 4 MiB ανά αίτημα, 64 KB ανά γραμμή. */
const MAX_BATCH_ROWS = 2000;
const MAX_BATCH_BYTES = 2 * 1024 * 1024;
export const MAX_ROW_BYTES = 64 * 1024;

/** Στοιχείο που δεν ανέβηκε γιατί είναι πολύ μεγάλο, όπως το λέμε στον χρήστη. */
export interface HeldRow {
  tbl: string;
  id: string;
  name: string | null;
  day: string | null;
  /** Η σελίδα όπου το μικραίνει. */
  path: string | null;
  /** Το `updated_at` του. Μόλις αλλάξει, δεν είναι πια το ίδιο στοιχείο. */
  version: string;
}

export interface Item {
  tbl: string;
  row: AnyRow & { id: string };
  bytes: number;
}

const encoder = new TextEncoder();
const measure = (tbl: string, row: Item['row']): Item => ({
  tbl,
  row,
  bytes: encoder.encode(JSON.stringify(row)).length,
});

/** Μια διαγραφή χωράει πάντα: οι άλλες συσκευές χρειάζονται μόνο το ποιο και το πότε. */
function fitDeletion({ tbl, row }: Item): Item {
  const { id, user_id, created_at, updated_at, deleted_at } = row;
  return measure(tbl, { id, user_id, created_at, updated_at, deleted_at });
}

const isDeletion = ({ row }: Item) => row.deleted_at != null;

function pack(items: Item[]): Item[][] {
  const batches: Item[][] = [];
  let bytes = 0;
  for (const item of items) {
    const last = batches.at(-1);
    if (last && last.length < MAX_BATCH_ROWS && bytes + item.bytes <= MAX_BATCH_BYTES) {
      last.push(item);
      bytes += item.bytes;
    } else {
      batches.push([item]);
      bytes = item.bytes;
    }
  }
  return batches;
}

/**
 * Οι διαγραφές φεύγουν πρώτες και χωριστά: γεμάτος λογαριασμός αρνείται όποιο αίτημα έχει
 * κάτι καινούριο, και δεν θα άδειαζε ποτέ. Γραμμές χωρίς κανονικό id μένουν έξω· τις
 * άφηνε να μπουν η εισαγωγή ως τις 24/12/2026.
 */
export function planPush(changes: SyncChange[]): { batches: Item[][]; tooBig: Item[] } {
  const items = changes.flatMap(({ tbl, rows }) =>
    rows.filter(hasId).map((row) => {
      const item = measure(tbl, row);
      return item.bytes > MAX_ROW_BYTES && isDeletion(item) ? fitDeletion(item) : item;
    }),
  );
  const fitting = items.filter((item) => item.bytes <= MAX_ROW_BYTES);
  return {
    batches: [
      ...pack(fitting.filter(isDeletion)),
      ...pack(fitting.filter((item) => !isDeletion(item))),
    ],
    tooBig: items.filter((item) => item.bytes > MAX_ROW_BYTES),
  };
}

function toChanges(items: Item[]): SyncChange[] {
  const byTable = new Map<string, AnyRow[]>();
  for (const { tbl, row } of items) {
    const rows = byTable.get(tbl);
    if (rows) rows.push(row);
    else byTable.set(tbl, [row]);
  }
  return [...byTable].map(([tbl, rows]) => ({ tbl, rows }));
}

const isTooLarge = (err: unknown) => err instanceof ApiError && err.code === 'row_too_large';

/**
 * Στέλνει το πακέτο και επιστρέφει όσα αρνήθηκε ο server ως πολύ μεγάλα. Μετράει λίγο
 * διαφορετικά από εμάς, άρα στο όριο ο λόγος είναι δικός του: μισό μισό ως την ένοχη γραμμή.
 */
export async function sendBatch(
  items: Item[],
  send: (changes: SyncChange[]) => Promise<void>,
): Promise<Item[]> {
  try {
    await send(toChanges(items));
    return [];
  } catch (err) {
    if (!isTooLarge(err)) throw err;
    if (items.length === 1) return items;
    const half = Math.ceil(items.length / 2);
    return [
      ...(await sendBatch(items.slice(0, half), send)),
      ...(await sendBatch(items.slice(half), send)),
    ];
  }
}
