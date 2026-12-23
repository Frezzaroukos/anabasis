import { sourceOf } from '../domain/stepSources';
import { nameKey } from '../domain/exerciseNames';
import { isWorkingSet } from '../domain/setFilters';
import { achieveStep, listCompletedWorkouts, listExercises, listSkills, undoStep, updateSettings } from './queries';
import { db } from './schema';
import { getCurrentUserId } from './session';
import type { SetEntry, Skill, SkillStep } from './types';

/** Τα σετ δείχνουν ότι έγινε ένα σκαλί που δεν έχει σημειωθεί. */
export interface StepEvidence {
  skill: Skill;
  /** Το πιο ψηλό σκαλί που φαίνεται. */
  step: SkillStep;
  /** Αυτό και όσα είναι ανοιχτά από κάτω του, με τη σειρά. */
  steps: SkillStep[];
  exercise: string;
  value: number;
  addedKg: number | null;
  /** Η πρώτη φορά που πιάστηκε ο στόχος. */
  at: string;
  workoutId: string;
}

/** Στα αρνητικά και στα μισά κρατήματα η άσκηση δεν έγινε ολόκληρη. */
const PARTIAL = new Set(['negative', 'half_hold']);

const reached = (set: SetEntry, step: SkillStep, addedKg: number): number | null => {
  const value = step.target_type === 'hold' ? set.hold_seconds : set.reps;
  return value != null && value >= step.target_value && (set.weight_kg ?? 0) >= addedKg ? value : null;
};

/**
 * Σκαλιά που δείχνουν τα σετ, ένα ανά skill. Είναι ερώτηση και όχι απόφαση: η εφαρμογή δεν
 * ξέρει αν ένα muscle-up έγινε με φόρα.
 */
export async function getStepEvidence(): Promise<StepEvidence[]> {
  const uid = getCurrentUserId();
  const [skills, allSteps, completions, settings, exercises] = await Promise.all([
    listSkills(),
    db.skill_steps.toArray(),
    db.user_skill_step_completions.where('user_id').equals(uid).toArray(),
    db.app_settings.where('user_id').equals(uid).first(),
    listExercises(),
  ]);
  const settled = new Set(completions.filter((c) => c.deleted_at == null).map((c) => c.skill_step_id));
  const notYet = new Set(settings?.steps_not_yet ?? []);

  const byKey = new Map<string, string[]>();
  for (const e of exercises) byKey.set(nameKey(e.name), [...(byKey.get(nameKey(e.name)) ?? []), e.id]);
  const nameOf = new Map(exercises.map((e) => [e.id, e.name]));

  const open = skills.map((skill) => ({
    skill,
    steps: allSteps
      .filter((s) => s.skill_id === skill.id && s.deleted_at == null && !settled.has(s.id))
      .sort((a, b) => a.step_number - b.step_number),
  }));
  const wanted = open.flatMap(({ skill, steps }) =>
    steps
      .filter((step) => !notYet.has(step.id))
      .map((step) => {
        const { exercises: keys, addedKg } = sourceOf(step);
        return { skill, step, addedKg, ids: new Set(keys.flatMap((key) => byKey.get(key) ?? [])) };
      })
      .filter((w) => w.ids.size > 0),
  );
  if (wanted.length === 0) return [];

  const workouts = new Map((await listCompletedWorkouts()).map((w) => [w.id, w]));
  const sets = (
    await db.sets.where('exercise_id').anyOf([...new Set(wanted.flatMap((w) => [...w.ids]))]).toArray()
  )
    .filter((s) => isWorkingSet(s) && !PARTIAL.has(s.set_type) && workouts.has(s.workout_id))
    .sort(
      (a, b) =>
        workouts.get(a.workout_id)!.started_at.localeCompare(workouts.get(b.workout_id)!.started_at) ||
        a.set_number - b.set_number,
    );

  const best = new Map<string, StepEvidence>();
  for (const { skill, step, addedKg, ids } of wanted) {
    const first = sets.find((s) => ids.has(s.exercise_id) && reached(s, step, addedKg) !== null);
    if (!first || (best.get(skill.id)?.step.step_number ?? 0) > step.step_number) continue;
    best.set(skill.id, {
      skill,
      step,
      steps: open
        .find((o) => o.skill.id === skill.id)!
        .steps.filter((s) => s.step_number <= step.step_number),
      exercise: nameOf.get(first.exercise_id)!,
      value: reached(first, step, addedKg)!,
      addedKg: first.weight_kg || null,
      at: workouts.get(first.workout_id)!.started_at,
      workoutId: first.workout_id,
    });
  }
  return [...best.values()];
}

/** Όλα τα σκαλιά μαζί: η οθόνη δεν δείχνει ποτέ μια σκάλα στη μέση. */
const together = (work: () => Promise<void>) =>
  db.transaction(
    'rw',
    [db.skill_steps, db.user_skill_step_completions, db.user_skill_progress],
    work,
  );

/** «Ναι»: το σκαλί με την επίδοση του σετ, όσα είναι από κάτω με τον στόχο τους. */
export function acceptEvidence(evidence: StepEvidence): Promise<void> {
  const { skill, step, steps, value, addedKg, at, workoutId } = evidence;
  return together(async () => {
    for (const s of steps) {
      const top = s.id === step.id;
      await achieveStep(skill.id, s.id, top ? value : s.target_value, top ? addedKg : null, {
        at,
        workoutId: top ? workoutId : null,
      });
    }
  });
}

export function undoEvidence({ skill, steps }: StepEvidence): Promise<void> {
  return together(async () => {
    for (const s of [...steps].reverse()) await undoStep(skill.id, s.id);
  });
}

/** «Όχι ακόμα»: δεν ξαναρωτά για αυτό το σκαλί, σε καμία συσκευή. */
export async function declineEvidence({ step }: StepEvidence): Promise<void> {
  const settings = await db.app_settings.where('user_id').equals(getCurrentUserId()).first();
  await updateSettings({
    steps_not_yet: [...new Set([...(settings?.steps_not_yet ?? []), step.id])],
  });
}
