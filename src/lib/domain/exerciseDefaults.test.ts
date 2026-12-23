import { describe, expect, it } from 'vitest';
import { inferExerciseDefaults } from './exerciseDefaults';

describe('inferExerciseDefaults', () => {
  it.each([
    // όνομα, κατηγορία, σωματικό βάρος, μονάδα
    ['Muscle Up', 'pull', true, 'reps'],
    ['Pull ups', 'pull', true, 'reps'],
    ['Έλξεις', 'pull', true, 'reps'],
    ['Planche Lean Hold', 'push', true, 'sec'],
    ['Handstand', 'push', true, 'sec'],
    ['Handstand walk', 'push', true, 'reps'],
    ['Leg press', 'legs', false, 'kg'],
    ['Lunges', 'legs', false, 'kg'],
    ['Cable flys', 'push', false, 'kg'],
    ['Cable row', 'pull', false, 'kg'],
    ['Lying leg raises', 'core', false, 'kg'],
    ['Farmer walk', 'other', false, 'kg'],
  ])('%s', (name, category, bodyweight, unit) => {
    const made = inferExerciseDefaults(name);
    expect([made.category, made.is_bodyweight, made.default_unit]).toEqual([
      category,
      bodyweight,
      unit,
    ]);
  });

  it('is a hold when the notes wrote seconds, whatever the name says', () => {
    expect(inferExerciseDefaults('Jump rope', true)).toMatchObject({
      default_unit: 'sec',
      movement_type: 'skill',
      is_weighted: false,
    });
  });
});
