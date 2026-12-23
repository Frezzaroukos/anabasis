import type { SkillStep } from '../db/types';
import { nameKey } from './exerciseNames';

/** Ποια σετ δείχνουν ότι έγινε ένα σκαλί. */
export interface StepSource {
  /** Κλειδιά ονομάτων (`nameKey`): πιάνουν και τη δική του άσκηση με το ίδιο όνομα. */
  exercises: string[];
  /** Πρόσθετο βάρος, όταν το λέει το ίδιο το σκαλί. */
  addedKg: number;
}

const PULL_UPS = ['Pull-ups', 'Weighted Pull-ups'];

/**
 * Έτοιμα σκαλιά, ανά skill και αριθμό (βλ. seeds.ts). Μόνο όπου το όνομα της άσκησης λέει
 * ακριβώς αυτό: ένα «Front Lever, 10 δευτερόλεπτα» δεν λέει ποια παραλλαγή ήταν.
 */
const BUILTIN: Record<string, { exercises: string[]; addedKg?: number }> = {
  '1.1': { exercises: PULL_UPS },
  '1.5': { exercises: ['Muscle-up'] },
  '7.1': { exercises: PULL_UPS },
  '7.2': { exercises: PULL_UPS, addedKg: 30 },
  '8.2': { exercises: ['L-Sit'] },
};

const BUILTIN_ID = /^ss-0*(\d+)-0000-4000-8000-0*(\d+)$/;

/** «Archer pull-up x5» → «Archer pull-up», «Weighted dip +20kg x5» → «Weighted dip». */
const withoutTarget = (name: string) =>
  name.replace(/\s*(?:[x×]\s*\d+|\+?\d+(?:[.,]\d+)?\s*(?:kg|s|sec|δευτ))(?=\s|$)/giu, '');

export function sourceOf(step: Pick<SkillStep, 'id' | 'name' | 'added_weight_kg'>): StepSource {
  const [, skill, number] = BUILTIN_ID.exec(step.id) ?? [];
  const known = BUILTIN[`${skill}.${number}`];
  return {
    exercises: [...(known?.exercises ?? []), withoutTarget(step.name)].map(nameKey).filter(Boolean),
    addedKg: Math.max(known?.addedKg ?? 0, step.added_weight_kg ?? 0),
  };
}
