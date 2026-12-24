/**
 * Σε ποιον ανήκουν τα τοπικά rows, και τι γίνεται όταν αλλάζει χέρια η συσκευή.
 *
 * Τοπικό σβήσιμο ≠ διαγραφή. Το logout αδειάζει τη ΣΥΣΚΕΥΗ, οπότε τα rows
 * φεύγουν χωρίς tombstone. Μέχρι τις 23/12/2026 έμεναν σημαδεμένα ως
 * διαγραμμένα με φρέσκια ώρα· το επόμενο login του ίδιου ανθρώπου στην ίδια
 * συσκευή τα έσπρωχνε και έσβηνε skills, μετρήσεις και πλάνο από το cloud.
 */
import type { Table } from 'dexie';
import { db } from './schema';
import { unmarkAccountProfile } from './accountProfiles';
import { builtinEdits, loadSeeds, resetBuiltins } from './builtins';
import { setCurrentUserId } from './session';
import { toCanonicalSettings, UNTOUCHED_AT } from './rowIdentity';
import { USER_DATA_TABLES } from './queries';
import { mergeRows } from './uniqueMerge';

type OwnedTable = Table<Record<string, unknown>, string>;

/** Πίνακες χωρίς δικό τους `user_id`: ανήκουν μέσω του γονέα. */
export const CHILD_TABLES = {
  sets: { parent: 'workouts', key: 'workout_id' },
  skill_steps: { parent: 'skills', key: 'skill_id' },
  program_days: { parent: 'programs', key: 'program_id' },
  program_exercises: { parent: 'programs', key: 'program_id' },
} as const;

function tablesByName(): Record<string, OwnedTable> {
  return USER_DATA_TABLES() as unknown as Record<string, OwnedTable>;
}

/** Όλοι οι πίνακες με δικό τους `user_id`. Βγαίνει από το σχήμα: κανένας δεν ξεχνιέται. */
function ownedTables(): [string, OwnedTable][] {
  return Object.entries(tablesByName()).filter(
    ([name]) => name !== 'users' && !(name in CHILD_TABLES),
  );
}

/**
 * Αφαιρεί από ΑΥΤΗ τη συσκευή ό,τι ανήκει στο προφίλ. Δεν ταξιδεύει με το sync.
 * Οι έτοιμες ασκήσεις και σκάλες μένουν, χωρίς ό,τι είχε αλλάξει σε αυτές.
 */
export async function deleteProfile(id: string): Promise<void> {
  const tables = tablesByName();
  const seeds = await loadSeeds();
  const local = [db.events_outgoing, db.friends_cache];
  await db.transaction('rw', [...Object.values(tables), ...local], async () => {
    for (const [name, { parent, key }] of Object.entries(CHILD_TABLES)) {
      const parentIds = await tables[parent]!.where('user_id').equals(id).primaryKeys();
      if (parentIds.length > 0) await tables[name]!.where(key).anyOf(parentIds).delete();
    }
    for (const [, table] of ownedTables()) await table.where('user_id').equals(id).delete();
    await db.events_outgoing.where('user_id').equals(id).delete();
    await db.users.delete(id);
    // Οι φίλοι του δεν μένουν για τον επόμενο που θα συνδεθεί εδώ.
    await db.friends_cache.clear();
    await resetBuiltins(seeds);
  });
  unmarkAccountProfile(id);
}

/**
 * Το προφίλ μένει στη συσκευή, κλειστό, γιατί έχει αλλαγές που δεν έφυγαν ποτέ. Τις
 * γραμμές του τις ξεχωρίζει το `user_id`. Οι αλλαγές του στα έτοιμα δεν έχουν, και θα
 * τις έβλεπε ο επόμενος: περιμένουν στη γραμμή του προφίλ μέχρι να ξαναμπεί.
 */
export async function closeProfile(id: string): Promise<void> {
  const seeds = await loadSeeds();
  await db.transaction('rw', Object.values(tablesByName()), async () => {
    await db.users.update(id, { builtin_edits: await builtinEdits() });
    await resetBuiltins(seeds);
  });
}

export async function reopenProfile(id: string): Promise<void> {
  const tables = tablesByName();
  await db.transaction('rw', Object.values(tables), async () => {
    const edits = (await db.users.get(id))?.builtin_edits;
    if (!edits) return;
    for (const [name, rows] of Object.entries(edits)) {
      if (tables[name] && Array.isArray(rows)) await mergeRows(name, tables[name], rows);
    }
    await db.users.update(id, { builtin_edits: undefined });
  });
}

/**
 * Σκουπίδια που άφησε το παλιό logout: tombstones ενός λογαριασμού που δεν έχει
 * πια προφίλ εδώ. Το cloud έχει την αλήθεια — αν έμεναν, θα τη διέγραφαν.
 */
async function dropLeftoverTombstones(accountId: string): Promise<void> {
  const tables = tablesByName();
  const deadSkills = await tables
    .skills!.where('user_id')
    .equals(accountId)
    .filter((r) => r.deleted_at != null)
    .primaryKeys();
  if (deadSkills.length > 0) await db.skill_steps.where('skill_id').anyOf(deadSkills).delete();
  for (const [, table] of ownedTables()) {
    await table
      .where('user_id')
      .equals(accountId)
      .filter((r) => r.deleted_at != null)
      .delete();
  }
}

export interface AdoptOptions {
  /**
   * Ο λογαριασμός υπάρχει ήδη στο cloud. Τότε όνομα και ρυθμίσεις του επισκέπτη
   * μπαίνουν μόνο αν ο λογαριασμός δεν έχει δικά του.
   */
  intoExisting?: boolean;
}

/**
 * Τα δεδομένα του επισκέπτη γίνονται δεδομένα του λογαριασμού. Οι ώρες μένουν
 * όπως είναι: το sync που ακολουθεί στέλνει τα πάντα, και το last-write-wins
 * πρέπει να συγκρίνει το πότε ΑΛΛΑΞΕ κάτι, όχι το πότε έγινε η σύνδεση.
 *
 * Αν ο λογαριασμός έχει ήδη προφίλ σε αυτή τη συσκευή, απλώς ανοίγει εκείνο.
 */
export async function migrateProfileUserId(
  oldId: string,
  newId: string,
  opts: AdoptOptions = {},
): Promise<void> {
  if (oldId === newId) return;
  if (await db.users.get(newId)) {
    setCurrentUserId(newId);
    return;
  }

  await db.transaction('rw', Object.values(tablesByName()), async () => {
    await dropLeftoverTombstones(newId);

    for (const [name, table] of ownedTables()) {
      if (name === 'app_settings') continue;
      await table.where('user_id').equals(oldId).modify({ user_id: newId });
    }

    const settings = await db.app_settings.where('user_id').equals(oldId).first();
    if (settings) {
      const mine = toCanonicalSettings({ ...settings, user_id: newId });
      await db.app_settings.where('user_id').anyOf([oldId, newId]).delete();
      await db.app_settings.put({
        ...mine,
        updated_at: opts.intoExisting ? UNTOUCHED_AT : mine.updated_at,
      });
    }

    const me = await db.users.get(oldId);
    if (me) {
      await db.users.delete(oldId);
      await db.users.add({
        ...me,
        id: newId,
        updated_at: opts.intoExisting ? UNTOUCHED_AT : me.updated_at,
      });
    }
  });

  setCurrentUserId(newId);
}
