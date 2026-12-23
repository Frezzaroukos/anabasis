import { i18n } from '@/i18n';
import { SEED_ACTIVITIES } from './db/seeds';
import type { Activity } from './db/types';

const SEED_LABEL = new Map(SEED_ACTIVITIES.map((a) => [a.id, a.label]));

/** Οι έτοιμες δραστηριότητες στη γλώσσα του χρήστη· ό,τι ονόμασε ο ίδιος μένει όπως το έγραψε. */
export function inUserLanguage(activity: Activity): Activity {
  const key = `activity.${activity.key}`;
  if (SEED_LABEL.get(activity.id) !== activity.label || !i18n.exists(key)) return activity;
  return { ...activity, label: i18n.t(key) };
}
