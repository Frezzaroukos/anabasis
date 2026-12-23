import { db } from './schema';
import { getCurrentUserId } from './session';

/**
 * Πότε έγινε κάθε ζωντανή προπόνηση του χρήστη (id → started_at). Το `created_at`
 * ενός σετ λέει μόνο πότε γράφτηκε: μετά από εισαγωγή ιστορικού όλα τα παλιά σετ
 * έχουν την ημέρα της εισαγωγής.
 */
export async function getWorkoutStarts(): Promise<Map<string, string>> {
  const workouts = await db.workouts.where('user_id').equals(getCurrentUserId()).toArray();
  return new Map(workouts.filter((w) => w.deleted_at == null).map((w) => [w.id, w.started_at]));
}
