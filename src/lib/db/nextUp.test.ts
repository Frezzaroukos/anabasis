import { beforeEach, describe, expect, it } from 'vitest';
import { getNextUp } from './nextUp';
import {
  addProgramExercise,
  createProgram,
  createProgramDay,
  endWorkout,
  startWorkout,
  startWorkoutFromProgramDay,
} from './queries';
import { db } from './schema';
import { SEED_EXERCISES } from './seeds';
import { setCurrentUserId } from './session';

const pull = SEED_EXERCISES.find((e) => e.name === 'Pull-ups')!.id;

async function program(name: string, days: string[], empty: string[] = []) {
  const { id } = await createProgram(name);
  const ids: string[] = [];
  for (const day of days) {
    const row = await createProgramDay(id, day);
    if (!empty.includes(day)) await addProgramExercise(id, { exercise_id: pull, program_day_id: row.id });
    ids.push(row.id);
  }
  return { id, days: ids };
}
async function did(dayId: string, date: string) {
  const started = await startWorkoutFromProgramDay(dayId, date);
  await endWorkout(started!.workout.id);
}

beforeEach(async () => {
  setCurrentUserId('next-up');
  await Promise.all([db.programs, db.program_days, db.program_exercises, db.workouts].map((t) => t.clear()));
});

describe('ποια μέρα του προγράμματος έχει σειρά', () => {
  const now = new Date(2026, 7, 20, 12);

  it('χωρίς πρόγραμμα, καμία', async () => {
    expect(await getNextUp(now)).toBeNull();
  });

  it('καινούργιο πρόγραμμα: η πρώτη μέρα που έχει ασκήσεις', async () => {
    await program('Split', ['Rest', 'Upper', 'Lower'], ['Rest']);
    expect(await getNextUp(now)).toMatchObject({ name: 'Upper', exercises: 1, lastDone: null });
  });

  it('η επόμενη από αυτήν που έγινε τελευταία, και μετά ξανά από την αρχή', async () => {
    const split = await program('Split', ['Upper', 'Lower']);
    await did(split.days[0]!, '2026-08-17');
    expect((await getNextUp(now))?.name).toBe('Lower');
    await did(split.days[1]!, '2026-08-18');
    expect(await getNextUp(now)).toMatchObject({ name: 'Upper', lastDone: '2026-08-17' });
  });

  it('προπονήσεις εκτός προγράμματος δεν αλλάζουν τη σειρά', async () => {
    const split = await program('Split', ['Upper', 'Lower']);
    await did(split.days[0]!, '2026-08-17');
    const run = await startWorkout('run', '2026-08-19');
    await endWorkout(run.id);
    expect((await getNextUp(now))?.name).toBe('Lower');
  });

  it('πρόγραμμα που σταμάτησε πριν από έναν μήνα δεν προτείνεται πια', async () => {
    const split = await program('Split', ['Upper', 'Lower']);
    await did(split.days[0]!, '2026-07-10');
    expect(await getNextUp(now)).toBeNull();
  });
});
