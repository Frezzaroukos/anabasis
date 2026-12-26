import type { TFunction } from 'i18next';
import { expect, it } from 'vitest';
import type { PersonalRecord } from '@/lib/db/types';
import { shownRecord } from './shownRecord';

const t = ((key: string) => key) as unknown as TFunction;
const record = (exercise_id: string, type: string, value: number) =>
  ({ id: `${exercise_id}-${type}`, exercise_id, type, value, achieved_at: '2026-12-26' }) as PersonalRecord;
const exercises = [{ exerciseId: 'dips', name: 'Dips' }, { exerciseId: 'pull', name: 'Weighted Pull-ups' }];

it('προτιμά τα κιλά, ακόμα κι αν η άσκηση έγινε δεύτερη', () => {
  const records = [record('dips', 'max_reps', 20), record('pull', 'max_weight', 40)];
  expect(shownRecord(t, records, exercises, 'kg')).toEqual({
    exercise: 'Weighted Pull-ups',
    kind: 'history.pr.max_weight',
    value: '40 kg',
  });
});

it('χωρίς ρεκόρ δεν προσφέρει τίποτα', () => {
  expect(shownRecord(t, [], exercises, 'kg')).toBeUndefined();
});
