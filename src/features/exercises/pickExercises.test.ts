import { describe, expect, it } from 'vitest';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import { groupForPicker, searchExercises } from './pickExercises';

const found = (query: string) => searchExercises(SEED_EXERCISES, query).map((e) => e.name);

describe('searchExercises', () => {
  it('shows everything until you type', () => {
    expect(found(' ')).toHaveLength(SEED_EXERCISES.length);
  });

  it('matches part of the name, however it is written', () => {
    expect(found('pullup')).toContain('Pull-ups');
    expect(found('dumbbell bench')).toEqual(['Dumbbell Bench Press']);
  });

  it.each([
    ['ohp', 'Overhead Press'],
    ['πάγκος', 'Bench Press'],
    ['έλξεις', 'Pull-ups'],
    ['rdl', 'Romanian Deadlift'],
  ])('puts first what «%s» means', (query, name) => {
    expect(found(query)[0]).toBe(name);
  });

  it('finds nothing for something else', () => {
    expect(found('zzz')).toEqual([]);
  });
});

describe('groupForPicker', () => {
  it('also shows the categories you made', () => {
    const neck = { ...SEED_EXERCISES[0]!, id: 'x', name: 'Neck Curls', category: 'neck' };
    const groups = groupForPicker([...SEED_EXERCISES, neck]);
    expect(groups.map((g) => g.category)).toEqual(['push', 'pull', 'legs', 'core', 'other', 'neck']);
    expect(groups.flatMap((g) => g.items)).toHaveLength(SEED_EXERCISES.length + 1);
  });
});
