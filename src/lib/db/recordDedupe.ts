/**
 * Διπλά ρεκόρ από δύο συσκευές.
 *
 * Τα ρεκόρ δεν τα γράφει ο χρήστης· τα υπολογίζει κάθε συσκευή από τα σετ, με
 * δικά της τυχαία ids. Αν δύο συσκευές κάνουν τον ίδιο υπολογισμό πριν μιλήσουν
 * μεταξύ τους, το cloud κρατά κάθε ρεκόρ δύο φορές.
 *
 * Τα ids μένουν τυχαία σκόπιμα: ο server απορρίπτει για πάντα ένα id που έχει
 * καθαριστεί (gc_graveyard), άρα ένα id που βγαίνει από το περιεχόμενο δεν θα
 * μπορούσε να ξαναγεννηθεί αν το ρεκόρ έπεφτε και ξαναγινόταν.
 */
import { db } from './schema';
import type { PersonalRecord } from './types';
import { recomputeActivityPRs, recomputePRsForExercise } from './queries';

/** Ένα σετ (ή μια προπόνηση) δίνει το πολύ μία γραμμή ανά τύπο ρεκόρ. */
export function recordKey(r: PersonalRecord): string {
  const source = r.set_id ?? `${r.workout_id}.${r.exercise_id ?? r.activity_kind ?? ''}`;
  return `${r.type}|${source}`;
}

/**
 * Κρατά μία γραμμή ανά ρεκόρ. Νικά το μικρότερο id, οπότε όλες οι συσκευές
 * σβήνουν τις ίδιες. Όταν δύο γραμμές διαφωνούν στην ΤΙΜΗ (το σετ άλλαξε σε
 * δύο μέρη), την αλήθεια την έχει το σετ: ξαναϋπολογίζεται η άσκηση.
 *
 * Επιστρέφει πόσες γραμμές έφυγαν.
 */
export async function dedupeRecords(userId: string): Promise<number> {
  const live = (await db.personal_records.where('user_id').equals(userId).toArray()).filter(
    (r) => r.deleted_at == null,
  );
  const groups = new Map<string, PersonalRecord[]>();
  for (const r of live) {
    const key = recordKey(r);
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }

  const extras: PersonalRecord[] = [];
  const exercises = new Set<string>();
  const activities = new Set<string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => (a.id < b.id ? -1 : 1));
    const values = new Set<number>();
    for (const r of group) {
      if (values.has(r.value)) extras.push(r);
      values.add(r.value);
    }
    if (values.size > 1) {
      if (group[0]!.exercise_id) exercises.add(group[0]!.exercise_id);
      else if (group[0]!.activity_kind) activities.add(group[0]!.activity_kind);
    }
  }

  if (extras.length > 0) {
    const t = new Date().toISOString();
    await db.personal_records.bulkPut(extras.map((r) => ({ ...r, deleted_at: t, updated_at: t })));
  }
  for (const id of exercises) await recomputePRsForExercise(id);
  for (const kind of activities) await recomputeActivityPRs(kind);
  return extras.length;
}
