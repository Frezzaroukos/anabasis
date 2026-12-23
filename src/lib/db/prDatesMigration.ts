/**
 * One-time διόρθωση ήδη αποθηκευμένων PR με λάθος `achieved_at`.
 *
 * Πριν από το fix «PR ακολουθεί τη μέρα της προπόνησης», PR από backdated /
 * εισαγμένες / μετακινημένες προπονήσεις γράφτηκαν με την ώρα του import ή της
 * καταχώρισης. Το `recomputePRsForExercise` διορθώνει πλέον το achieved_at στη
 * θέση του (ίδιο id) — εδώ το τρέχουμε ΜΙΑ φορά ανά προφίλ για ΟΛΕΣ τις
 * ασκήσεις και τα activity PRs. Χωρίς schema bump· η σημαία ζει σε localStorage.
 *
 * v2 (22/11): ξανατρέχει μία φορά για να γεμίσουν τα νέα ρεκόρ συνολικού φορτίου
 * (`max_total_load`/`e1rm_total`) από το ιστορικό των BW ασκήσεων.
 *
 * v2 (PR engine): ξανατρέχει ΜΙΑ φορά για να χτιστούν και τα νέα ρεκόρ
 * (συνεδρίας, σχετική δύναμη, κατά προσέγγιση σωματικό βάρος) από το υπάρχον
 * ιστορικό. Δεν φτιάχνει ψεύτικα PR: η πρώτη τιμή ανά (άσκηση, τύπο) είναι
 * baseline και ο `realPRs` δεν την μετράει.
 *
 * v3 (PR-2, 24/11): ξανατρέχει ΜΙΑ φορά για τα «reps στο ίδιο φορτίο» και το
 * reps-ισοδύναμο των ασκήσεων σώματος. Κανένα XP (NON_XP_PR_TYPES).
 *
 * Idempotent (το recompute είναι), και αν αποτύχει δεν σημαδεύουμε τη σημαία →
 * ξαναδοκιμάζει στο επόμενο boot.
 */
import { db } from './schema';
import { getCurrentUserId } from './session';
import { recomputeActivityPRs, recomputePRsForExercise } from './queries';

export const PR_DATES_FLAG_PREFIX = 'anabasis:pr-dates-v3:';

function flagKey(uid: string): string {
  return `${PR_DATES_FLAG_PREFIX}${uid}`;
}

function isDone(uid: string): boolean {
  try {
    return globalThis.localStorage?.getItem(flagKey(uid)) === '1';
  } catch {
    return false;
  }
}

function markDone(uid: string): void {
  try {
    globalThis.localStorage?.setItem(flagKey(uid), '1');
  } catch {
    /* χωρίς storage ξανατρέχει στο επόμενο boot — ακίνδυνο (idempotent) */
  }
}

/**
 * Τύποι που γράφει ΜΟΝΟ η τρέχουσα έκδοση των κανόνων. Αν ανεβάσεις την έκδοση
 * της σημαίας, άλλαξέ τους μαζί.
 */
const CURRENT_RULES_ONLY = new Set(['rep_equivalent', 'reps_at_load']);

/**
 * Μετά από login: αν τα ρεκόρ ήρθαν από το cloud ήδη υπολογισμένα με τους
 * τρέχοντες κανόνες, η νέα συσκευή δεν τα ξαναϋπολογίζει. Σε κινητό με μεγάλο
 * ιστορικό αυτό έπαιρνε κοντά ένα λεπτό.
 */
export async function trustSyncedRecords(uid: string): Promise<void> {
  if (isDone(uid)) return;
  const current = await db.personal_records
    .where('user_id')
    .equals(uid)
    .filter((r) => r.deleted_at == null && CURRENT_RULES_ONLY.has(r.type))
    .first();
  if (current) markDone(uid);
}

async function snapshotLivePRs(uid: string): Promise<Map<string, string>> {
  const rows = await db.personal_records.where('user_id').equals(uid).toArray();
  return new Map(rows.filter((r) => r.deleted_at == null).map((r) => [r.id, r.achieved_at]));
}

export type PRDatesMigrationResult =
  | { status: 'skipped' }
  | { status: 'done'; fixed: number }
  | { status: 'failed' };

/**
 * Ξαναχτίζει όλα τα ρεκόρ από το ιστορικό. `false` = άλλαξε προφίλ στη μέση και
 * σταμάτησε, για να μη γράψει στο λάθος.
 */
export async function rebuildRecords(uid: string): Promise<boolean> {
  const workouts = (await db.workouts.where('user_id').equals(uid).toArray()).filter(
    (w) => w.deleted_at == null,
  );
  const sets = await db.sets
    .where('workout_id')
    .anyOf(workouts.map((w) => w.id))
    .toArray();
  const exercises = new Set(sets.filter((s) => s.deleted_at == null).map((s) => s.exercise_id));
  for (const exerciseId of exercises) {
    if (getCurrentUserId() !== uid) return false;
    await recomputePRsForExercise(exerciseId);
  }
  for (const kind of new Set(workouts.map((w) => w.activity_kind))) {
    if (getCurrentUserId() !== uid) return false;
    await recomputeActivityPRs(kind);
  }
  return true;
}

/** `fixed` = PR rows που άλλαξαν ημερομηνία, προστέθηκαν ή αντικαταστάθηκαν. */
export async function runPRDatesMigration(): Promise<PRDatesMigrationResult> {
  const uid = getCurrentUserId();
  if (isDone(uid)) return { status: 'skipped' };
  try {
    const before = await snapshotLivePRs(uid);
    if (!(await rebuildRecords(uid))) return { status: 'failed' };

    const after = await snapshotLivePRs(uid);
    let fixed = 0;
    for (const [id, at] of after) if (before.get(id) !== at) fixed += 1;
    for (const id of before.keys()) if (!after.has(id)) fixed += 1;
    markDone(uid);
    console.info(`[migration] pr-dates-v3: ${fixed} PR rows fixed`);
    return { status: 'done', fixed };
  } catch (err) {
    console.warn('[migration] pr-dates-v3 failed — will retry next boot', err);
    return { status: 'failed' };
  }
}

/**
 * Προγραμματίζει το migration σε idle ΑΦΟΥ ολοκληρωθεί το πρώτο sync (αν
 * υπάρχει λογαριασμός). `waitForSync` το δίνει ο caller (βλ. App.tsx) ώστε
 * αυτό το module να μένει ανεξάρτητο από το sync engine.
 */
export function schedulePRDatesMigration(waitForSync: () => Promise<void>): void {
  void waitForSync().then(() => {
    const run = () => void runPRDatesMigration();
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
      .requestIdleCallback;
    if (ric) ric(run, { timeout: 10_000 });
    else setTimeout(run, 3000);
  });
}
