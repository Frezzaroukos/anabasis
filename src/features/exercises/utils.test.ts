import { describe, expect, it } from 'vitest';
import type { Exercise, Skill } from '@/lib/db/types';
import {
  arrangeLibrary,
  categoryDotClass,
  groupLikelyDuplicates,
  inLibraryView,
  normalizeSkillCategory,
  type LibraryItem,
} from './utils';

const t = '2026-01-01T00:00:00.000Z';

function makeExercise(overrides: Partial<Exercise>): Exercise {
  return {
    id: 'ex-1',
    user_id: null,
    name: 'Push-up',
    category: 'push',
    movement_type: 'compound',
    equipment: [],
    is_weighted: false,
    is_bodyweight: true,
    default_unit: 'reps',
    notes: null,
    is_archived: false,
    created_at: t,
    updated_at: t,
    deleted_at: null,
    ...overrides,
  };
}

function makeSkill(overrides: Partial<Skill>): Skill {
  return {
    id: 'sk-1',
    user_id: null,
    name: 'Planche',
    short_code: 'PL',
    category: 'push',
    description: '',
    ultimate_goal: '',
    difficulty: 4,
    display_order: 0,
    is_archived: false,
    created_at: t,
    updated_at: t,
    ...overrides,
  };
}

describe('normalizeSkillCategory', () => {
  it('ρίχνει τα skill-only categories στο αντίστοιχο exercise section', () => {
    expect(normalizeSkillCategory('lower')).toBe('legs');
    expect(normalizeSkillCategory('mixed')).toBe('other');
  });

  it('αφήνει ίδιο ό,τι ήδη ταυτίζεται', () => {
    expect(normalizeSkillCategory('push')).toBe('push');
    expect(normalizeSkillCategory('custom-thing')).toBe('custom-thing');
  });
});

const exerciseItem = (overrides: Partial<Exercise>): LibraryItem => ({
  kind: 'exercise',
  exercise: makeExercise(overrides),
});
const skillItem = (overrides: Partial<Skill>): LibraryItem => ({
  kind: 'skill',
  skill: makeSkill(overrides),
});

describe('arrangeLibrary', () => {
  const summaryOf = (id: string) =>
    ({
      row: { lastTrainedAt: '2026-05-01T08:00:00.000Z', setCount: 2 },
      squat: { lastTrainedAt: '2026-03-01T08:00:00.000Z', setCount: 9 },
    })[id];
  const items = [
    exerciseItem({ id: 'squat', name: 'Zercher Squat', category: 'legs' }),
    exerciseItem({ id: 'row', name: 'Row', category: 'pull' }),
    exerciseItem({ id: 'new', name: 'Bench Press', category: 'push' }),
    skillItem({ id: 'pistol', name: 'Airborne Lunge', category: 'lower' }),
  ];
  const names = (sort: 'name' | 'recent' | 'frequency') =>
    arrangeLibrary(items, sort, summaryOf).map((g) => [
      g.category,
      ...g.items.map((i) => (i.kind === 'exercise' ? i.exercise.name : i.skill.name)),
    ]);

  it('αλφαβητικά: μία ενότητα ανά κατηγορία, με τα skills μέσα στη δική τους', () => {
    expect(names('name')).toEqual([
      ['legs', 'Airborne Lunge', 'Zercher Squat'],
      ['pull', 'Row'],
      ['push', 'Bench Press'],
    ]);
  });

  it('με σειρά χρήσης: μία λίστα, και η σειρά φτάνει ως την οθόνη', () => {
    expect(names('recent')).toEqual([
      [null, 'Row', 'Zercher Squat', 'Airborne Lunge', 'Bench Press'],
    ]);
    expect(names('frequency')).toEqual([
      [null, 'Zercher Squat', 'Row', 'Airborne Lunge', 'Bench Press'],
    ]);
  });

  it('χωρίς τίποτα να δείξει, δεν δίνει άδεια ενότητα', () => {
    expect(arrangeLibrary([], 'name', summaryOf)).toEqual([]);
    expect(arrangeLibrary([], 'recent', summaryOf)).toEqual([]);
  });
});

describe('inLibraryView', () => {
  const mine = { user_id: 'user-a', is_archived: false };
  const builtin = { user_id: null, is_archived: false };
  const archived = { user_id: 'user-a', is_archived: true };
  const see = (row: typeof mine | typeof builtin, view: Parameters<typeof inLibraryView>[1], used = false) =>
    inLibraryView(row, view, { userId: 'user-a', used });

  it('all: ό,τι δεν είναι αρχειοθετημένο', () => {
    expect([see(mine, 'all'), see(builtin, 'all'), see(archived, 'all')]).toEqual([true, true, false]);
  });

  it('mine: μόνο τα δικά σου', () => {
    expect([see(mine, 'mine'), see(builtin, 'mine'), see(archived, 'mine')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('used/unused: κατά χρήση, ποτέ αρχειοθετημένα', () => {
    expect([see(mine, 'used', true), see(mine, 'used', false)]).toEqual([true, false]);
    expect([see(mine, 'unused', true), see(mine, 'unused', false)]).toEqual([false, true]);
    expect([see(archived, 'used', true), see(archived, 'unused', false)]).toEqual([false, false]);
  });

  it('archived: μόνο αυτά', () => {
    expect([see(mine, 'archived'), see(archived, 'archived')]).toEqual([false, true]);
  });
});

describe('categoryDotClass', () => {
  it('παραμένει ίδιο για τα builtin exercise categories (δεν έσπασε από το merge)', () => {
    expect(categoryDotClass('legs')).toBe('bg-category-legs');
    expect(categoryDotClass('unknown')).toBe('bg-category-mixed');
  });
});

describe('groupLikelyDuplicates', () => {
  it('ομαδοποιεί διπλότυπα με διαφορετικό id και ορθογραφία', () => {
    const rows = [
      makeExercise({ id: 'a', name: 'Pull up' }),
      makeExercise({ id: 'b', name: 'Pull-ups' }),
      makeExercise({ id: 'c', name: 'Squat' }),
    ];
    const groups = groupLikelyDuplicates(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  it('δεν προτείνει τίποτα όταν όλες είναι μοναδικές', () => {
    const rows = [
      makeExercise({ id: 'a', name: 'Bench Press' }),
      makeExercise({ id: 'b', name: 'Back Squat' }),
    ];
    expect(groupLikelyDuplicates(rows)).toEqual([]);
  });
});
