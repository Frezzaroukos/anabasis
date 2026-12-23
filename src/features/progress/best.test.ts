import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { PersonalRecord } from '@/lib/db/types';
import { bestOf } from './best';

const t = ((key: string) => key.split('.')[1]) as unknown as TFunction;
const record = (type: PersonalRecord['type'], value: number) => ({ type, value }) as PersonalRecord;

describe('το καλύτερο σε μια άσκηση', () => {
  it('κιλά όπου υπάρχουν· στις ασκήσεις σώματος όσα πρόσθεσες', () => {
    const records = [record('max_weight', 25), record('max_weight', 30), record('max_reps', 12)];
    expect(bestOf(records, false, 'kg', t)).toBe('30 kg');
    expect(bestOf(records, true, 'kg', t)).toBe('+30 kg');
    expect(bestOf([record('max_weight', 100)], false, 'lb', t)).toBe('220.5 lb');
  });

  it('αλλιώς κράτημα, αλλιώς επαναλήψεις, αλλιώς τίποτα', () => {
    expect(bestOf([record('max_hold', 20), record('max_reps', 3)], true, 'kg', t)).toBe('20 sec');
    expect(bestOf([record('max_reps', 12)], true, 'kg', t)).toBe('12 reps');
    expect(bestOf([record('session_sets', 5)], true, 'kg', t)).toBeNull();
    expect(bestOf([], true, 'kg', t)).toBeNull();
  });
});
