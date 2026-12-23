import {
  countProgramDaySessions,
  getProgramWithExercises,
  listProgramDays,
  listPrograms,
} from './queries';
import { countProgramDayExercises } from './schedule';

export interface StartableProgram {
  id: string;
  name: string;
  days: {
    id: string;
    name: string;
    /** Ο αριθμός που θα πάρει η επόμενη φορά: «Πάνω #4». */
    number: number;
    exercises: number;
  }[];
  /** Για προγράμματα χωρίς μέρες, που ξεκινούν ολόκληρα. */
  exercises: number;
}

/** Προγράμματα από τα οποία μπορεί να ξεκινήσει κάτι· τα άδεια λείπουν. */
export async function listStartable(): Promise<StartableProgram[]> {
  const programs = await Promise.all(
    (await listPrograms()).map(async ({ id, name }) => {
      const days = await Promise.all(
        (await listProgramDays(id)).map(async (day) => ({
          id: day.id,
          name: day.name,
          number: (await countProgramDaySessions(day.id)) + 1,
          exercises: await countProgramDayExercises(day.id),
        })),
      );
      const exercises =
        days.length === 0 ? ((await getProgramWithExercises(id))?.exercises.length ?? 0) : 0;
      return { id, name, days, exercises };
    }),
  );
  return programs.filter((p) => p.days.length > 0 || p.exercises > 0);
}
