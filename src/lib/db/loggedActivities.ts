import type { Activity } from './types';
import { db } from './schema';
import { listActivities } from './queries';
import { getCurrentUserId } from './session';

/** Οι δραστηριότητες χωρίς σετ (τρέξιμο, ποδήλατο…) που έχει καταγράψει έστω μία φορά. */
export async function listLoggedCardio(): Promise<Activity[]> {
  const [activities, workouts] = await Promise.all([
    listActivities(true),
    db.workouts.where('user_id').equals(getCurrentUserId()).toArray(),
  ]);
  const logged = new Set(
    workouts.filter((w) => w.deleted_at == null && w.ended_at != null).map((w) => w.activity_kind),
  );
  return activities.filter((a) => !a.uses_sets && logged.has(a.key));
}
