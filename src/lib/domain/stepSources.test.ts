import { describe, expect, it } from 'vitest';
import { SEED_EXERCISES, SEED_SKILL_STEPS } from '../db/seeds';
import { nameKey } from './exerciseNames';
import { sourceOf } from './stepSources';

const step = (name: string, id = 'δικό του', added_weight_kg: number | null = null) =>
  sourceOf({ id, name, added_weight_kg });

describe('ποια άσκηση δείχνει ένα σκαλί', () => {
  it('τα έτοιμα σκαλιά που δείχνει μια έτοιμη άσκηση είναι αυτά και μόνο', () => {
    const known = new Set(SEED_EXERCISES.map((e) => nameKey(e.name)));
    const shown = SEED_SKILL_STEPS.filter((s) => sourceOf(s).exercises.some((key) => known.has(key)));
    expect(shown.map((s) => s.name)).toEqual([
      'Strict pull-up x10',
      'Strict bar muscle-up x1',
      'Planche Lean',
      'Pull-ups x15',
      'Weighted pull-up +30kg x5',
      'Archer pull-up x5',
      'One-arm chin-up x1',
      'Full L-sit',
    ]);
  });

  it.each([
    ['Archer pull-up x5', 'archerpullup'],
    ['Weighted dip +20 kg x5', 'weighteddip'],
    ['Freestanding HS 30s', 'freestandinghs'],
    ['Tuck Planche', 'tuckplanche'],
  ])('το «%s» ψάχνεται χωρίς τον στόχο του', (name, key) => {
    expect(step(name).exercises).toEqual([key]);
  });

  it('το βάρος έρχεται από το σκαλί', () => {
    expect(step('Weighted dip', 'x', 40).addedKg).toBe(40);
    expect(step('Dip').addedKg).toBe(0);
  });
});
