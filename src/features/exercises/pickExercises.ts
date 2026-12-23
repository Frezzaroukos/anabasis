import { matchExerciseName } from '@/features/workout/matchExercise';
import { nameMatches } from '@/lib/domain/exerciseNames';
import { BUILTIN_EXERCISE_CATEGORIES, type Exercise } from '@/lib/db/types';

export interface PickerGroup {
  category: string;
  items: Exercise[];
}

/**
 * Αναζήτηση για επιλογή άσκησης. Εκτός από το όνομα, βρίσκει και ό,τι εννοείς με
 * συντομογραφία ή στα ελληνικά («ohp», «πάγκος»), που το όνομα δεν το περιέχει.
 */
export function searchExercises(exercises: Exercise[], query: string): Exercise[] {
  if (!query.trim()) return exercises;
  const hits = exercises.filter((e) => nameMatches(e.name, query));
  const meant = matchExerciseName(query, exercises).exercise;
  return meant && !hits.includes(meant) ? [meant, ...hits] : hits;
}

/** Ομάδες με τη σειρά των έτοιμων κατηγοριών, και μετά όσες έφτιαξες εσύ («grip», «neck»). */
export function groupForPicker(exercises: Exercise[]): PickerGroup[] {
  const buckets = new Map<string, Exercise[]>(BUILTIN_EXERCISE_CATEGORIES.map((c) => [c, []]));
  for (const ex of exercises) {
    const items = buckets.get(ex.category);
    if (items) items.push(ex);
    else buckets.set(ex.category, [ex]);
  }
  const own = [...buckets.keys()].slice(BUILTIN_EXERCISE_CATEGORIES.length).sort();
  return [...BUILTIN_EXERCISE_CATEGORIES, ...own].map((category) => ({
    category,
    items: buckets.get(category)!,
  }));
}
