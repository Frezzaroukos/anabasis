/**
 * Οι έτοιμες ασκήσεις, σκάλες και δραστηριότητες, και ό,τι αλλάζει σε αυτές ο χρήστης.
 *
 * Κάθε συσκευή τις φυτεύει μόνη της, με το ίδιο id παντού. Οι αλλαγές όμως ανήκουν
 * στον λογαριασμό: ταξιδεύουν με το sync και δεν μένουν για τον επόμενο που θα
 * συνδεθεί εδώ. Ανέγγιχτη γραμμή έχει ώρα `UNTOUCHED_AT`, οπότε χάνει από κάθε
 * αλλαγή που έγινε αλλού, όσο παλιά κι αν είναι.
 */
import type { Table } from 'dexie';
import { isUntouched, UNTOUCHED_AT } from './rowIdentity';
import { db } from './schema';

type Row = Record<string, unknown>;

const BUILTIN_TABLES = ['exercises', 'skills', 'skill_steps', 'activities'] as const;
export type BuiltinRows = Record<(typeof BUILTIN_TABLES)[number], Row[]>;

const tableOf = (name: string) => db.table(name) as Table<Row, string>;

/** Τα ids των seeds· τα υπόλοιπα είναι τυχαία UUID. */
const BUILTIN_ID = /^(?:(?:ex|sk)-0{8}|ss-\d{4}|a0{7})-0000-4000-8000-\d{12}$/;

export function isBuiltinId(id: unknown): boolean {
  return typeof id === 'string' && BUILTIN_ID.test(id);
}

/**
 * Έτοιμη γραμμή που ήρθε από το cloud, από αντίγραφο ή από έκδοση πριν τις
 * 23/12/2026, όπως πρέπει να είναι γραμμένη εδώ. Στο cloud έχει ιδιοκτήτη, εδώ δεν
 * ανήκει σε κανέναν. Παλιά η ανέγγιχτη είχε την ώρα της εγκατάστασης.
 */
export function canonicalBuiltin<T extends Row>(table: string, row: T): T {
  if (!isBuiltinId(row.id)) return row;
  const owned = table !== 'skill_steps' && row.user_id !== null;
  const stamped = row.updated_at === row.created_at && !isUntouched(row);
  if (!owned && !stamped) return row;
  return {
    ...row,
    ...(owned && { user_id: null }),
    ...(stamped && { updated_at: UNTOUCHED_AT }),
  };
}

/** Πριν ανοίξει transaction: ένα `import()` μέσα της θα την έκλεινε. */
export async function loadSeeds(): Promise<BuiltinRows> {
  const seeds = await import('./seeds');
  return {
    exercises: seeds.SEED_EXERCISES,
    skills: seeds.SEED_SKILLS,
    skill_steps: seeds.SEED_SKILL_STEPS,
    activities: seeds.SEED_ACTIVITIES,
  } as unknown as BuiltinRows;
}

/**
 * Προσθέτει ό,τι λείπει. Υπάρχουσα γραμμή δεν ξαναγράφεται με το seed: οι αλλαγές
 * του χρήστη βαραίνουν περισσότερο από τα δικά μας defaults.
 */
export async function plantBuiltins(seeds: BuiltinRows): Promise<void> {
  const created_at = new Date().toISOString();
  for (const name of BUILTIN_TABLES) {
    const found = await tableOf(name).bulkGet(seeds[name].map((seed) => String(seed.id)));
    const writes = seeds[name].flatMap((seed, i): Row[] => {
      const row = found[i];
      if (!row) return [{ ...seed, created_at, updated_at: UNTOUCHED_AT }];
      const fixed = canonicalBuiltin(name, row);
      return fixed === row ? [] : [fixed];
    });
    if (writes.length > 0) await tableOf(name).bulkPut(writes);
  }
}

/** Ό,τι άλλαξε ο χρήστης στα έτοιμα, μαζί με τα δικά του σκαλιά σε έτοιμες σκάλες. */
export async function builtinEdits(): Promise<BuiltinRows> {
  const rows = await Promise.all(
    BUILTIN_TABLES.map((name) =>
      tableOf(name)
        .filter((row) =>
          isBuiltinId(row.id) ? !isUntouched(row) : isBuiltinId(row.skill_id),
        )
        .toArray(),
    ),
  );
  return Object.fromEntries(BUILTIN_TABLES.map((name, i) => [name, rows[i]!])) as BuiltinRows;
}

/** Η βιβλιοθήκη όπως σε καινούργια συσκευή. Δεν ταξιδεύει με το sync. */
export async function resetBuiltins(seeds: BuiltinRows): Promise<void> {
  const edits = await builtinEdits();
  for (const name of BUILTIN_TABLES) {
    await tableOf(name).bulkDelete(edits[name].map((row) => String(row.id)));
  }
  await plantBuiltins(seeds);
}

/** Τα έτοιμα ξαναγίνονται όπως ήταν, σαν αλλαγή του χρήστη: ισχύει σε κάθε συσκευή. */
export async function revertBuiltins(seeds: BuiltinRows, at: string): Promise<void> {
  const edits = await builtinEdits();
  for (const name of BUILTIN_TABLES) {
    const original = new Map(seeds[name].map((seed) => [seed.id, seed]));
    const writes = edits[name].flatMap((row): Row[] => {
      const seed = original.get(row.id);
      if (seed) return [{ ...seed, created_at: row.created_at, updated_at: at }];
      // Δικό του σκαλί. Έτοιμο που δεν το ξέρει αυτή η έκδοση δεν το πειράζουμε.
      if (isBuiltinId(row.id) || row.deleted_at != null) return [];
      return [{ ...row, deleted_at: at, updated_at: at }];
    });
    await tableOf(name).bulkPut(writes);
  }
}
