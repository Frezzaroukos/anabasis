import { BUILTIN_PR_TYPES, type PersonalRecord } from '../db/types';
import { loadKey } from './pr';
import { realPRs } from './prBaseline';

/**
 * Η ροή «Πρόσφατα ρεκόρ» (αρχική + Ιστορικό). Μετά το backfill των νέων τύπων
 * τα ιστορικά PR πλημμύριζαν τη λίστα — εδώ μένουν ΜΟΝΟ:
 *  - πραγματικά ρεκόρ (όχι baseline, βλ. realPRs) των τελευταίων 30 ημερών,
 *  - ΕΝΑ ανά (άσκηση|δραστηριότητα, τύπο): το καλύτερο.
 * Όλα τα υπόλοιπα ζουν στην Πρόοδο (ανά άσκηση) — τίποτα δεν σβήνεται.
 */
export const RECENT_PR_DAYS = 30;

/** Τύποι όπου μικρότερη τιμή = καλύτερο (ρυθμός σε s/km). */
const LOWER_IS_BETTER: ReadonlySet<string> = new Set(['fastest_pace']);

type FeedRow = Pick<
  PersonalRecord,
  | 'exercise_id'
  | 'activity_kind'
  | 'type'
  | 'value'
  | 'weight_kg'
  | 'set_id'
  | 'workout_id'
  | 'achieved_at'
  | 'deleted_at'
>;

/** true όταν το `a` είναι καλύτερο ρεκόρ από το `b` (ίδια άσκηση+τύπος). */
function isBetter(a: FeedRow, b: FeedRow): boolean {
  if (a.type === 'reps_at_load') {
    // διαφορετικά φορτία: το βαρύτερο μετρά περισσότερο από τις reps στο ελαφρύ
    const la = loadKey(a.weight_kg);
    const lb = loadKey(b.weight_kg);
    if (la !== lb) return la > lb;
  }
  if (a.value !== b.value) {
    return LOWER_IS_BETTER.has(a.type) ? a.value < b.value : a.value > b.value;
  }
  return a.achieved_at > b.achieved_at; // ισοπαλία → το πιο πρόσφατο
}

/** Σε τι αναφέρεται ένα ρεκόρ: άσκηση ή δραστηριότητα. */
const subjectOf = (r: Pick<FeedRow, 'exercise_id' | 'activity_kind'>) =>
  r.exercise_id ?? `act:${r.activity_kind ?? ''}`;

/** ΕΝΑ ανά (άσκηση|δραστηριότητα, τύπο): το καλύτερο. */
function bestPerType<T extends FeedRow>(rows: ReadonlyArray<T>): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    const key = `${subjectOf(r)}|${r.type}`;
    const current = best.get(key);
    if (current == null || isBetter(r, current)) best.set(key, r);
  }
  // Το reps-ισοδύναμο είναι δεύτερη ματιά στο ίδιο σετ: όταν το σετ φαίνεται
  // ήδη με άλλο ρεκόρ (π.χ. max_reps), μη δείξεις το ίδιο επίτευγμα δύο φορές.
  const picked = [...best.values()];
  const setsShown = new Set(
    picked.filter((r) => r.type !== 'rep_equivalent' && r.set_id != null).map((r) => r.set_id),
  );
  return picked.filter(
    (r) => r.type !== 'rep_equivalent' || r.set_id == null || !setsShown.has(r.set_id),
  );
}

export function recentPRFeed<T extends FeedRow>(rows: ReadonlyArray<T>, now: Date): T[] {
  const since = new Date(now.getTime() - RECENT_PR_DAYS * 86_400_000).toISOString();
  // realPRs πάνω σε ΟΛΑ τα rows: το baseline κρίνεται από το πλήρες ιστορικό.
  const recent = realPRs(rows).filter((r) => r.achieved_at >= since);
  // Όσα έγιναν στην ίδια προπόνηση έχουν την ίδια ώρα. Χωρίς δεύτερο κριτήριο, κάθε
  // συσκευή τα έδειχνε με άλλη σειρά.
  return bestPerType(recent).sort(
    (a, b) =>
      b.achieved_at.localeCompare(a.achieved_at) ||
      subjectOf(a).localeCompare(subjectOf(b)) ||
      a.type.localeCompare(b.type),
  );
}

/** Αυτά που θα έλεγες σε έναν φίλο, πριν από όσα βγαίνουν με υπολογισμό. */
const TELLING: readonly string[] = [
  'max_weight',
  'max_hold',
  'max_reps',
  'reps_at_load',
  'longest_distance',
  'fastest_pace',
  'longest_duration',
];

export interface RecentRecord<T> {
  record: T;
  /** Πόσα ακόμη ρεκόρ έσπασε η ίδια άσκηση στο διάστημα. */
  more: number;
}

/**
 * Μία γραμμή ανά άσκηση. Το ίδιο σετ σπάει βάρος, 1RM, σχετική δύναμη και συνολικό φορτίο μαζί,
 * και τέσσερις θέσεις στην αρχική γέμιζαν με μία άσκηση.
 */
export function recentRecords<T extends FeedRow>(rows: ReadonlyArray<T>, now: Date): RecentRecord<T>[] {
  const bySubject = new Map<string, T[]>();
  for (const row of recentPRFeed(rows, now)) {
    const subject = subjectOf(row);
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), row]);
  }
  const rank = (row: T) => {
    const place = TELLING.indexOf(row.type);
    return place === -1 ? TELLING.length : place;
  };
  return [...bySubject.values()].map((broken) => ({
    record: broken.reduce((best, row) => (rank(row) < rank(best) ? row : best)),
    more: broken.length - 1,
  }));
}

export interface RecordGroup<T> {
  exerciseId: string | null;
  records: T[];
}

/**
 * Τα ρεκόρ μιας προπόνησης ανά άσκηση, με τη σειρά που έγιναν οι ασκήσεις. Ένα
 * καλό σετ σπάει τέσσερα-πέντε ρεκόρ μαζί· σε σκέτη λίστα η ίδια άσκηση γέμιζε
 * πέντε γραμμές.
 */
export function recordsByExercise<T extends FeedRow>(
  rows: ReadonlyArray<T>,
  exerciseOrder: readonly string[],
): RecordGroup<T>[] {
  const typeOrder = BUILTIN_PR_TYPES as readonly string[];
  const groups = new Map<string, RecordGroup<T>>();
  for (const r of bestPerType(rows.filter((row) => row.value > 0))) {
    const subject = subjectOf(r);
    const group = groups.get(subject) ?? { exerciseId: r.exercise_id, records: [] };
    group.records.push(r);
    groups.set(subject, group);
  }
  for (const { records } of groups.values()) {
    records.sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type));
  }
  const place = (g: RecordGroup<T>) => (g.exerciseId ? exerciseOrder.indexOf(g.exerciseId) : -1);
  return [...groups.values()].sort((a, b) => place(a) - place(b));
}
