import { resolveBodyweight, type ResolvedBodyweight } from '../domain/bodyweight';
import { db } from './schema';
import { getCurrentUserId } from './session';
import type { SetEntry } from './types';

export interface SetWithBodyweight {
  set: SetEntry;
  /** Το σωματικό βάρος προέρχεται από μεταγενέστερη μέτρηση (κατά προσέγγιση). */
  estimated: boolean;
  /** Άσκηση σωματικού βάρους, αλλά δεν ξέρουμε πόσο ζύγιζε: μετράει μόνο το πρόσθετο. */
  unknown: boolean;
}

export type BodyweightLookup = (set: SetEntry, day: string) => SetWithBodyweight;

/**
 * Το φορτίο σε άσκηση σωματικού βάρους είναι «σώμα + πρόσθετο». Τα σετ που γράφονται εδώ κρατούν
 * το βάρος της ημέρας τους· όσα ήρθαν από άλλη εφαρμογή ή γράφτηκαν πριν από την πρώτη ζύγιση το
 * παίρνουν από τις μετρήσεις (κανόνας: `resolveBodyweight`). Όγκος, στόχοι, γραφήματα και ρεκόρ
 * περνούν όλα από εδώ, αλλιώς η ίδια έλξη μετράει 45 kg στη μία οθόνη και 127 στην άλλη.
 */
export async function bodyweightLookup(userId = getCurrentUserId()): Promise<BodyweightLookup> {
  const [exercises, metrics] = await Promise.all([
    db.exercises.toArray(),
    db.body_metrics.where('user_id').equals(userId).toArray(),
  ]);
  const bodyweightExercises = new Set(exercises.filter((e) => e.is_bodyweight).map((e) => e.id));
  const history = metrics
    .filter((r) => r.deleted_at == null && r.weight_kg != null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const byDay = new Map<string, ResolvedBodyweight | null>();

  return (set, day) => {
    if (set.bodyweight_kg != null || !bodyweightExercises.has(set.exercise_id)) {
      return { set, estimated: false, unknown: false };
    }
    let found = byDay.get(day);
    if (found === undefined) {
      found = resolveBodyweight(history, day);
      byDay.set(day, found);
    }
    return found == null
      ? { set, estimated: false, unknown: true }
      : {
          set: { ...set, bodyweight_kg: found.kg },
          estimated: found.approximate,
          unknown: false,
        };
  };
}
