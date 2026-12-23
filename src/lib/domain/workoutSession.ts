/** Μια ανοιχτή προπόνηση παλιότερη από αυτό έχει ξεχαστεί· δεν γίνεται ακόμα. */
const STILL_TRAINING_MS = 6 * 60 * 60_000;

/** `created_at`: πότε άνοιξε στη συσκευή. Το `started_at` μπορεί να είναι παλιά μέρα. */
export function isStillTraining(workout: { created_at: string }, now = Date.now()): boolean {
  return now - Date.parse(workout.created_at) < STILL_TRAINING_MS;
}
