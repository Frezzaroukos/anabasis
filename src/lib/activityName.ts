import { i18n } from '@/i18n';
import { SEED_ACTIVITIES } from './db/seeds';
import type { Activity } from './db/types';
import { normalizeExerciseText } from './domain/exerciseNames';

const SEED_LABEL = new Map(SEED_ACTIVITIES.map((a) => [a.id, a.label]));

/** Οι έτοιμες δραστηριότητες στη γλώσσα του χρήστη· ό,τι ονόμασε ο ίδιος μένει όπως το έγραψε. */
export function inUserLanguage(activity: Activity): Activity {
  const key = `activity.${activity.key}`;
  if (SEED_LABEL.get(activity.id) !== activity.label || !i18n.exists(key)) return activity;
  return { ...activity, label: i18n.t(key) };
}

/**
 * Η δραστηριότητα που εννοεί ένας ελεύθερος τίτλος: «τρέξιμο», «Basketball με φίλους».
 * Μετράει μόνο στην αρχή: τα «Πόδια μετά το τρέξιμο» είναι προπόνηση με σετ. Το «Άλλο»
 * μόνο σκέτο, γιατί είναι και κοινή λέξη.
 */
export function activityInTitle(title: string, activities: Activity[]): Activity | undefined {
  const text = `${normalizeExerciseText(title)} `;
  const matches = (activity: Activity) =>
    [activity.label, activity.key].map(normalizeExerciseText).some((name) => {
      if (!name) return false;
      return activity.key === 'other' ? text === `${name} ` : text.startsWith(`${name} `);
    });
  return activities
    .filter((a) => !a.is_archived && matches(a))
    .sort((a, b) => b.label.length - a.label.length)[0];
}
