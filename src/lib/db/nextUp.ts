import { countProgramDayExercises } from './schedule';
import {
  getProgramWithExercises,
  listCompletedWorkouts,
  listProgramDays,
  listPrograms,
  localDay,
} from './queries';

/** Η προπόνηση που σειρά έχει, σύμφωνα με το πρόγραμμα που ακολουθεί ο χρήστης. */
export interface NextUp {
  programId: string;
  programName: string;
  /** `null` = πρόγραμμα χωρίς ξεχωριστές μέρες. */
  dayId: string | null;
  name: string;
  exercises: number;
  /** Πότε έγινε τελευταία φορά, σε τοπική μέρα. */
  lastDone: string | null;
}

/** Μετά από τόσο καιρό χωρίς αυτό, το πρόγραμμα δεν είναι πια «αυτό που ακολουθεί». */
const FORGOTTEN_AFTER_DAYS = 28;

/**
 * Η μέρα μετά από αυτήν που έκανε τελευταία, κυκλικά. Αν δεν έχει αρχίσει κανένα
 * πρόγραμμα, η πρώτη μέρα του πιο πρόσφατου. Κενά προγράμματα δεν προτείνονται.
 */
export async function getNextUp(now = new Date()): Promise<NextUp | null> {
  const [programs, workouts] = await Promise.all([listPrograms(), listCompletedWorkouts()]);
  if (programs.length === 0) return null;
  const known = new Set(programs.map((p) => p.id));
  const done = workouts.filter((w) => w.program_id != null && known.has(w.program_id));
  const last = done[0];
  if (last) {
    const age = (now.getTime() - new Date(last.started_at).getTime()) / 86_400_000;
    if (age > FORGOTTEN_AFTER_DAYS) return null;
  }
  const newest = [...programs].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const candidates = last ? programs.filter((p) => p.id === last.program_id) : newest;

  for (const program of candidates) {
    const days = await listProgramDays(program.id);
    const dayBefore = days.findIndex((d) => d.id === last?.program_day_id);
    for (let i = 1; i <= days.length; i++) {
      const day = days[(dayBefore + i) % days.length]!;
      const exercises = await countProgramDayExercises(day.id);
      if (exercises === 0) continue;
      const previous = done.find((w) => w.program_day_id === day.id);
      return {
        programId: program.id,
        programName: program.name,
        dayId: day.id,
        name: day.name,
        exercises,
        lastDone: previous ? localDay(new Date(previous.started_at)) : null,
      };
    }
    if (days.length > 0) continue;
    const exercises = (await getProgramWithExercises(program.id))?.exercises.length ?? 0;
    if (exercises === 0) continue;
    return {
      programId: program.id,
      programName: program.name,
      dayId: null,
      name: program.name,
      exercises,
      lastDone: last ? localDay(new Date(last.started_at)) : null,
    };
  }
  return null;
}
