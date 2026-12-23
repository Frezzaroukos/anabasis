import { describe, expect, it } from 'vitest';
import {
  cmToIn,
  formatLength,
  formatWeight,
  inToCm,
  kgToLb,
  lbToKg,
  lengthUnitFor,
  parseLengthToCm,
  parseWeightToKg,
  toDisplayLength,
  toDisplayWeight,
  weightFromField,
} from './units';
import type { WeightUnit } from './db/types';

describe('kgToLb / lbToKg', () => {
  it('μετατρέπει σωστά και προς τις δύο κατευθύνσεις', () => {
    expect(kgToLb(100)).toBeCloseTo(220.462, 2);
    expect(lbToKg(220.462)).toBeCloseTo(100, 2);
  });

  it('kg→lb→kg κύκλος γυρίζει στο ίδιο νούμερο (ακριβής SI μετατροπή)', () => {
    expect(lbToKg(kgToLb(100))).toBeCloseTo(100, 9);
  });
});

describe('toDisplayWeight', () => {
  it.each([1.25, 6.8, 11.3, 21.25, 75.3, 111.4, 102.06])(
    'σε kg δείχνει ακριβώς το βάρος που γράφτηκε: %s',
    (kg) => {
      expect(toDisplayWeight(kg, 'kg')).toBe(kg);
    },
  );

  it.each([2.5, 6.25, 45, 132.25, 225, 315.75])(
    'σε lb το βάρος που γράφτηκε γυρίζει ίδιο μετά την αποθήκευση σε kg: %s',
    (lb) => {
      expect(toDisplayWeight(parseWeightToKg(lb, 'lb'), 'lb')).toBe(lb);
    },
  );

  it('ό,τι υπολογίσαμε εμείς στρογγυλεύεται στο μισό', () => {
    expect(toDisplayWeight(116.6667, 'kg', 'computed')).toBe(116.5);
    expect(toDisplayWeight(100, 'lb', 'computed')).toBe(220.5);
  });

  it('το σωματικό βάρος έχει ένα δεκαδικό', () => {
    expect(toDisplayWeight(78.53, 'kg', 'body')).toBe(78.5);
    expect(toDisplayWeight(78.57, 'kg', 'body')).toBe(78.6);
  });
});

describe('weightFromField', () => {
  it('όσο το πεδίο δείχνει το αρχικό βάρος, τα κιλά δεν αλλάζουν', () => {
    const shown = toDisplayWeight(70, 'lb');
    expect(parseWeightToKg(shown, 'lb')).not.toBe(70);
    expect(weightFromField(shown, 'lb', 70)).toBe(70);
  });

  it('άλλος αριθμός ή καινούριο πεδίο → ό,τι γράφτηκε', () => {
    expect(weightFromField(155, 'lb', 70)).toBe(70.31);
    expect(weightFromField(82.5, 'kg', null)).toBe(82.5);
  });
});

describe('formatWeight', () => {
  it('προσθέτει τη μονάδα by default', () => {
    expect(formatWeight(78.5, 'kg', { granularity: 'body' })).toBe('78.5 kg');
    expect(formatWeight(100, 'lb', { granularity: 'computed' })).toBe('220.5 lb');
  });

  it('withUnit:false → μόνο ο αριθμός, χωρίς μονάδα', () => {
    expect(formatWeight(80, 'kg', { withUnit: false })).toBe('80');
  });

  it('δεν προσθέτει ψεύτικα δεκαδικά σε ακέραιες τιμές', () => {
    expect(formatWeight(8000, 'kg')).toBe('8000 kg');
  });
});

describe('parseWeightToKg', () => {
  it('kg περνάει ουσιαστικά ως έχει', () => {
    expect(parseWeightToKg(82.5, 'kg')).toBe(82.5);
  });

  it('lb μετατρέπεται σε kg', () => {
    expect(parseWeightToKg(225, 'lb')).toBeCloseTo(102.06, 2);
  });
});

describe('round-trip: format→parse δεν «γλιστράει» παραπέρα σε κάθε κύκλο', () => {
  const cases: Array<{ kg: number; unit: WeightUnit; granularity: 'load' | 'computed' | 'body' }> = [
    { kg: 100, unit: 'lb', granularity: 'load' },
    { kg: 60, unit: 'lb', granularity: 'load' },
    { kg: 20.412, unit: 'lb', granularity: 'computed' },
    { kg: 78.5, unit: 'lb', granularity: 'body' },
    { kg: 82.5, unit: 'kg', granularity: 'load' },
    { kg: 78.53, unit: 'kg', granularity: 'body' },
  ];

  for (const { kg, unit, granularity } of cases) {
    it(`${kg}kg σε ${unit} (${granularity}) σταθεροποιείται μετά τον πρώτο κύκλο`, () => {
      const displayed = toDisplayWeight(kg, unit, granularity);
      const backToKg = parseWeightToKg(displayed, unit);
      const displayedAgain = toDisplayWeight(backToKg, unit, granularity);
      // Ο ΔΕΥΤΕΡΟΣ κύκλος format→parse→format δίνει ΤΟ ΙΔΙΟ αποτέλεσμα με τον
      // πρώτο — η στρογγυλοποίηση σταθεροποιείται, δεν συσσωρεύει σφάλμα.
      expect(displayedAgain).toBe(displayed);

      // Κι ένας τρίτος κύκλος για σιγουριά.
      const backToKg2 = parseWeightToKg(displayedAgain, unit);
      const displayedThirdTime = toDisplayWeight(backToKg2, unit, granularity);
      expect(displayedThirdTime).toBe(displayed);
    });
  }
});

describe('περιφέρειες — cm ↔ in', () => {
  it('cmToIn / inToCm χρησιμοποιούν 2.54', () => {
    expect(cmToIn(2.54)).toBeCloseTo(1, 9);
    expect(inToCm(1)).toBeCloseTo(2.54, 9);
    expect(cmToIn(30.48)).toBeCloseTo(12, 6);
  });

  it('λίστα → 12 in → cm κύκλος επιστρέφει ~30.48', () => {
    expect(parseLengthToCm(12, 'in')).toBeCloseTo(30.48, 2);
  });

  it('lengthUnitFor: kg→cm, lb→in', () => {
    expect(lengthUnitFor('kg')).toBe('cm');
    expect(lengthUnitFor('lb')).toBe('in');
  });

  it('toDisplayLength: cm μένει, in μετατρέπεται με 1 δεκαδικό', () => {
    expect(toDisplayLength(82.5, 'cm')).toBe(82.5);
    // 82.5cm = 32.48in → 32.5
    expect(toDisplayLength(82.5, 'in')).toBe(32.5);
  });

  it('parseLengthToCm: cm ως έχει, in → cm με 2 δεκαδικά', () => {
    expect(parseLengthToCm(82.5, 'cm')).toBe(82.5);
    expect(parseLengthToCm(32.5, 'in')).toBeCloseTo(82.55, 2);
  });

  it('formatLength: προσθέτει μονάδα εκτός αν withUnit:false', () => {
    expect(formatLength(82.5, 'cm')).toBe('82.5 cm');
    expect(formatLength(82.5, 'cm', { withUnit: false })).toBe('82.5');
  });
});
