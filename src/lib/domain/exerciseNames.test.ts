import { describe, expect, it } from 'vitest';
import { findByName, nameKey, nameMatches } from './exerciseNames';

describe('nameKey', () => {
  it.each([
    ['Pull-ups', 'pull up'],
    ['Pull-ups', 'Pullups'],
    ['Calf Raise', 'calves raises'],
    ['Cable Chest Fly', 'cable chest flyes'],
    ['Κάμψεις', 'καμψεις'],
    ['  Barbell   Row ', 'barbell_rows'],
  ])('%s = %s', (a, b) => {
    expect(nameKey(a)).toBe(nameKey(b));
  });

  it.each([
    ['Front Squat', 'Back Squat'],
    ['Bench Press', 'Dumbbell Bench Press'],
    ['Muscle-up', 'Ring Muscle-up'],
  ])('%s ≠ %s', (a, b) => {
    expect(nameKey(a)).not.toBe(nameKey(b));
  });
});

describe('findByName', () => {
  const builtin = { name: 'Muscle-up', user_id: null };
  const own = { name: 'Muscle Up', user_id: 'me' };
  const press = { name: 'Dumbbell Bench Press', user_id: null };

  it('prefers yours, because your history is there', () => {
    expect(findByName([builtin, own], 'muscle ups')).toBe(own);
    expect(findByName([builtin], 'muscle ups')).toBe(builtin);
  });

  it('reads the way other apps write the equipment', () => {
    expect(findByName([builtin, press], 'Bench Press (Dumbbell)')).toBe(press);
    expect(findByName([builtin, press], 'Bench Press (Barbell)')).toBeUndefined();
  });

  it('finds nothing without a name', () => {
    expect(findByName([builtin], ' - ')).toBeUndefined();
  });
});

describe('nameMatches', () => {
  it.each(['pull', 'pullup', 'pull-u', 'up pull', 'PULL UPS', ' '])('«%s» finds Pull-ups', (query) => {
    expect(nameMatches('Pull-ups', query)).toBe(true);
  });

  it('matches Greek without accents', () => {
    expect(nameMatches('Πιέσεις ώμων', 'ωμων')).toBe(true);
  });

  it('does not match other exercises', () => {
    expect(nameMatches('Pull-ups', 'push')).toBe(false);
    expect(nameMatches('Pull-ups', 'pull down')).toBe(false);
  });
});
