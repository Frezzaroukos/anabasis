import { describe, expect, it } from 'vitest';
import { candidatesFromSet, isNewPR } from './pr';
import type { SetEntry } from '../db/types';

/**
 * Τα PR είναι η μόνη περιοχή όπου ένα σιωπηλό λάθος διαβρώνει την εμπιστοσύνη:
 * ένα ψεύτικο ρεκόρ είναι χειρότερο από κανένα ρεκόρ.
 */
const baseSet = (over: Partial<SetEntry> = {}): SetEntry => ({
  id: 's1',
  workout_id: 'w1',
  exercise_id: 'e1',
  set_number: 1,
  weight_kg: 100,
  bodyweight_kg: null,
  reps: 5,
  hold_seconds: null,
  rpe: null,
  rir: null,
  tempo: null,
  is_warmup: false,
  is_failure: false,
  set_type: 'normal',
  group_id: null,
  notes: null,
  rest_seconds: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
  ...over,
  rest_pause_reps: over.rest_pause_reps ?? [],
});

describe('candidatesFromSet', () => {
  it('βγάζει υποψηφιότητες για weighted σετ (βάρος + reps)', () => {
    const c = candidatesFromSet(baseSet());
    const types = c.map((x) => x.type);
    expect(types).toContain('max_weight');
    expect(types).toContain('max_reps');
    expect(types).toContain('max_volume');
    expect(types).toContain('e1rm');
    expect(c.find((x) => x.type === 'max_weight')?.value).toBe(100);
    expect(c.find((x) => x.type === 'max_reps')?.value).toBe(5);
  });

  it('βγάζει max_reps + max_volume για pure-bodyweight σετ (χωρίς added load)', () => {
    const c = candidatesFromSet(
      baseSet({ weight_kg: null, bodyweight_kg: 80, reps: 10 }),
    );
    const types = c.map((x) => x.type);
    expect(types).toContain('max_reps');
    expect(types).toContain('max_volume');
    expect(types).not.toContain('max_weight');
    expect(types).not.toContain('e1rm');
    expect(c.find((x) => x.type === 'max_reps')?.value).toBe(10);
    expect(c.find((x) => x.type === 'max_volume')?.value).toBe(800); // 80 * 10
  });

  it('βγάζει max_hold για isometric σετ (hold χωρίς reps)', () => {
    const c = candidatesFromSet(
      baseSet({ weight_kg: null, reps: null, hold_seconds: 12 }),
    );
    expect(c.map((x) => x.type)).toContain('max_hold');
    expect(c.find((x) => x.type === 'max_hold')?.value).toBe(12);
  });

  it('δεν βγάζει υποψηφιότητες από κενό σετ', () => {
    const c = candidatesFromSet(
      baseSet({ weight_kg: null, reps: null, hold_seconds: null }),
    );
    expect(c).toHaveLength(0);
  });

  it('βγάζει weighted + reps όταν weight_kg = 0 (pure bodyweight)', () => {
    const c = candidatesFromSet(
      baseSet({ weight_kg: 0, bodyweight_kg: 75, reps: 8 }),
    );
    const types = c.map((x) => x.type);
    expect(types).toContain('max_reps');
    expect(types).toContain('max_volume');
    expect(types).not.toContain('max_weight');
    expect(types).not.toContain('e1rm');
  });

  it('rest-pause mini-sets αυξάνουν μόνο το volume candidate, όχι reps/e1RM', () => {
    const c = candidatesFromSet(baseSet({ reps: 8, rest_pause_reps: [3, 2] }));
    expect(c.find((x) => x.type === 'max_volume')?.value).toBe(1300);
    expect(c.find((x) => x.type === 'max_reps')?.value).toBe(8);
    expect(c.find((x) => x.type === 'e1rm')?.value).toBeCloseTo(126.67, 1);
  });

  it('μισή επανάληψη (<1 rep, π.χ. 0.5) ΔΕΝ βγάζει max_weight / e1rm / total_load / rep_equivalent PR', () => {
    const c = candidatesFromSet(
      baseSet({ weight_kg: 100, bodyweight_kg: 82, reps: 0.5 }),
      { bodyweightExercise: true },
    );
    const types = c.map((x) => x.type);
    expect(types).not.toContain('max_weight');
    expect(types).not.toContain('e1rm');
    expect(types).not.toContain('max_total_load');
    expect(types).not.toContain('e1rm_total');
    expect(types).not.toContain('relative_strength');
    expect(types).not.toContain('rep_equivalent');
  });

  it('2.5 επαναλήψεις (≥1 rep) βγάζουν κανονικά max_weight + e1rm', () => {
    const c = candidatesFromSet(baseSet({ weight_kg: 80, reps: 2.5 }));
    expect(c.find((x) => x.type === 'max_weight')?.value).toBe(80);
    expect(c.find((x) => x.type === 'e1rm')?.value).toBeCloseTo(86.67, 1);
  });
});

describe('isNewPR', () => {
  const cand = { type: 'max_weight' as const, value: 100, reps: 5, weight_kg: 100 };

  it('χωρίς προηγούμενο ρεκόρ → πάντα νέο', () => {
    expect(isNewPR(cand, null)).toBe(true);
  });

  it('μεγαλύτερη τιμή → νέο ρεκόρ', () => {
    expect(isNewPR(cand, { type: 'max_weight', value: 95 })).toBe(true);
  });

  it('ίδια τιμή → ΟΧΙ νέο (αποφεύγει διπλά ρεκόρ)', () => {
    expect(isNewPR(cand, { type: 'max_weight', value: 100 })).toBe(false);
  });

  it('μικρότερη τιμή → ΟΧΙ νέο', () => {
    expect(isNewPR(cand, { type: 'max_weight', value: 120 })).toBe(false);
  });

  it('συγκρίνει μόνο ίδιου τύπου ρεκόρ', () => {
    expect(isNewPR(cand, { type: 'max_reps', value: 999 })).toBe(true);
  });
});
