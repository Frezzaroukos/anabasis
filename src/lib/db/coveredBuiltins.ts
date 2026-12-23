/**
 * Μία άσκηση, μία φορά: όποιος είχε φτιάξει δική του «Muscle Up» πριν μπει στη
 * βιβλιοθήκη, δεν βλέπει και την έτοιμη. Βγαίνει από τα δεδομένα κάθε φορά, οπότε
 * ισχύει σε κάθε συσκευή χωρίς να συγχρονίζεται κάτι.
 */

import { nameKey } from '@/lib/domain/exerciseNames';
import { db } from './schema';
import type { Exercise } from './types';

/**
 * Κρύβει τις έτοιμες που τις καλύπτει δική σου με το ίδιο όνομα. Αν όμως έχεις ήδη
 * καταγράψει κάτι στην έτοιμη, μένουν και οι δύο, και η οθόνη των ασκήσεων
 * προτείνει να τις ενώσεις.
 */
export async function hideCoveredBuiltins(exercises: Exercise[]): Promise<Exercise[]> {
  const own = new Set(
    exercises.filter((e) => e.user_id !== null && !e.is_archived).map((e) => nameKey(e.name)),
  );
  const covered = exercises
    .filter((e) => e.user_id === null && own.has(nameKey(e.name)))
    .map((e) => e.id);
  if (covered.length === 0) return exercises;

  const used = await Promise.all(covered.map(isUsed));
  const hidden = new Set(covered.filter((_, i) => !used[i]));
  return exercises.filter((e) => !hidden.has(e.id));
}

async function isUsed(exerciseId: string): Promise<boolean> {
  const counts = await Promise.all(
    [db.sets, db.program_exercises, db.goals].map((table) =>
      table.where('exercise_id').equals(exerciseId).count(),
    ),
  );
  return counts.some((count) => count > 0);
}
