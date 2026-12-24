/** Πώς λέγεται στον χρήστη ένα στοιχείο που δεν χωράει στον συγχρονισμό, και πού βρίσκεται. */
import { db } from '../db/schema';
import type { AnyRow } from '../db/uniqueMerge';
import type { HeldRow, Item } from './batches';

/** Η σελίδα του, και σε ποιο πεδίο είναι το id που θέλει. */
const PAGES: Record<string, [page: string, key?: string]> = {
  workouts: ['/history', 'id'],
  sets: ['/history', 'workout_id'],
  exercises: ['/exercises', 'id'],
  skills: ['/skills', 'id'],
  skill_steps: ['/skills', 'skill_id'],
  user_skill_progress: ['/skills', 'skill_id'],
  programs: ['/programs', 'id'],
  program_days: ['/programs', 'program_id'],
  program_exercises: ['/programs', 'program_id'],
  body_metrics: ['/body'],
  goals: ['/goals'],
  activities: ['/activities'],
  scheduled_sessions: ['/calendar'],
};

function pageOf(tbl: string, row: AnyRow): string | null {
  const [page, key] = PAGES[tbl] ?? [];
  if (!page) return null;
  return key ? `${page}/${encodeURIComponent(String(row[key]))}` : page;
}

const firstText = (...values: unknown[]) =>
  values.find((value): value is string => typeof value === 'string' && value !== '') ?? null;

export async function describeHeld({ tbl, row }: Item): Promise<HeldRow> {
  const [exercise, workout] = await Promise.all([
    typeof row.exercise_id === 'string' ? db.exercises.get(row.exercise_id) : undefined,
    typeof row.workout_id === 'string' ? db.workouts.get(row.workout_id) : undefined,
  ]);
  const name = firstText(row.name, row.title, row.workout_type, row.label, exercise?.name);
  return {
    tbl,
    id: row.id,
    // Μπορεί το ίδιο το όνομα να είναι το μεγάλο.
    name: name && name.slice(0, 80),
    day: firstText(row.started_at, row.date, workout?.started_at),
    path: pageOf(tbl, row),
    version: String(row.updated_at),
  };
}

/** Όσα υπάρχουν ακόμα όπως ήταν: μπορεί να σβήστηκαν ή να ήρθε νεότερη μορφή από άλλη συσκευή. */
export async function stillHeld(held: HeldRow[]): Promise<HeldRow[]> {
  const rows = await Promise.all(held.map(({ tbl, id }) => db.table(tbl).get(id)));
  return held.filter(({ version }, i) => String(rows[i]?.updated_at) === version);
}
