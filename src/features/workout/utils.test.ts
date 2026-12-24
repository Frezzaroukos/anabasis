import { describe, expect, it } from 'vitest';
import {
  formatLoad,
  formatPaceMinPerKm,
  groupColorClass,
  isEmptyDraftWorkout,
  isGroupedSetType,
  suggestDropWeightKg,
} from './utils';

describe('formatLoad', () => {
  it('bodyweight χωρίς πρόσθετο φορτίο → "BW"', () => {
    expect(formatLoad(null, null)).toBe('BW');
  });

  it('kg (default unit): δείχνει το βάρος όπως αποθηκεύτηκε', () => {
    expect(formatLoad(80, null)).toBe('80kg');
    expect(formatLoad(80, null, 'kg')).toBe('80kg');
  });

  it('BW + πρόσθετο φορτίο', () => {
    expect(formatLoad(20, 75, 'kg')).toBe('BW+20kg');
  });

  it('lb: μετατρέπει το αποθηκευμένο kg στη μονάδα του χρήστη', () => {
    // 100kg → 220.5lb (plate-realistic, βήμα 0.5)
    expect(formatLoad(100, null, 'lb')).toBe('220.5lb');
    expect(formatLoad(20, 75, 'lb')).toBe('BW+44lb');
  });
});

describe('isEmptyDraftWorkout', () => {
  it('set-logged χωρίς κανένα σετ → draft (discard, όχι finish)', () => {
    expect(isEmptyDraftWorkout(true, 0)).toBe(true);
  });

  it('set-logged με τουλάχιστον ένα σετ → όχι draft', () => {
    expect(isEmptyDraftWorkout(true, 1)).toBe(false);
    expect(isEmptyDraftWorkout(true, 5)).toBe(false);
  });

  it('δραστηριότητα χωρίς σετ (run/bike/...) → ποτέ draft, ακόμα και με 0 "σετ"', () => {
    expect(isEmptyDraftWorkout(false, 0)).toBe(false);
  });
});

describe('isGroupedSetType', () => {
  it('αναγνωρίζει μόνο dropset/superset', () => {
    expect(isGroupedSetType('dropset')).toBe(true);
    expect(isGroupedSetType('superset')).toBe(true);
    expect(isGroupedSetType('rest_pause')).toBe(false);
    expect(isGroupedSetType('normal')).toBe(false);
    expect(isGroupedSetType('warmup')).toBe(false);
    expect(isGroupedSetType('amrap')).toBe(false);
    expect(isGroupedSetType('failure')).toBe(false);
  });
});

describe('groupColorClass', () => {
  it('δίνει σταθερό χρώμα για το ίδιο group_id', () => {
    const a = groupColorClass('same-group-id');
    const b = groupColorClass('same-group-id');
    expect(a).toBe(b);
  });

  it('παράγει έγκυρη Tailwind class', () => {
    expect(groupColorClass('abc')).toMatch(/^border-l-2 border-\w+-500\/80$/);
  });
});

describe('formatPaceMinPerKm', () => {
  it('υπολογίζει ρυθμό σε min:ss/km', () => {
    // 5km σε 25 λεπτά (1500s) = 5:00/km
    expect(formatPaceMinPerKm(1500, 5)).toBe('5:00/km');
  });

  it('στρογγυλοποιεί σωστά τα δευτερόλεπτα', () => {
    // 10km σε 47:30 (2850s) = 4:45/km
    expect(formatPaceMinPerKm(2850, 10)).toBe('4:45/km');
  });

  it('επιστρέφει null όταν λείπει απόσταση ή χρόνος', () => {
    expect(formatPaceMinPerKm(0, 5)).toBeNull();
    expect(formatPaceMinPerKm(1500, 0)).toBeNull();
    expect(formatPaceMinPerKm(1500, -1)).toBeNull();
  });
});

describe('suggestDropWeightKg', () => {
  it('suggests ~80% rounded to 2.5kg', () => {
    expect(suggestDropWeightKg(100)).toBe(80);
    expect(suggestDropWeightKg(60)).toBe(47.5);
    expect(suggestDropWeightKg(30)).toBe(25);
  });
  it('returns null when there is no realistic drop or no weight', () => {
    expect(suggestDropWeightKg(null)).toBeNull();
    expect(suggestDropWeightKg(0)).toBeNull();
    expect(suggestDropWeightKg(2.5)).toBeNull();
    expect(suggestDropWeightKg(Number.NaN)).toBeNull();
  });
});
