import { beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import en from '@/i18n/en.json';
import { goalTitle } from './goalTitle';

/**
 * Ο τίτλος δείχνει τα βάρη στη μονάδα του χρήστη. Το storage είναι kg· για
 * χρήστη lb το «@ 61.23 kg» γίνεται «@ 135 lb». Default (χωρίς weightUnit)
 * μένει kg ώστε οι παλιοί καλούντες (dashboard) να μη σπάνε.
 */
let t: Parameters<typeof goalTitle>[0];

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
  t = i18next.t.bind(i18next) as unknown as Parameters<typeof goalTitle>[0];
});

describe('goalTitle — μονάδα βάρους (audit #11)', () => {
  it('top_weight: δείχνει lb όταν ο χρήστης είναι σε lb', () => {
    // 61.23 kg = 135 lb
    const title = goalTitle(
      t,
      { metric: 'top_weight', target: 61.23, period: 'week', activity_key: null, exercise_id: null },
      { exercise: 'Pull-up', weightUnit: 'lb' },
    );
    expect(title).toContain('135');
    expect(title).toContain('lb');
    expect(title).not.toContain('kg');
  });

  it('top_weight: δείχνει kg όταν ο χρήστης είναι σε kg', () => {
    const title = goalTitle(
      t,
      { metric: 'top_weight', target: 70, period: 'week', activity_key: null, exercise_id: null },
      { exercise: 'Pull-up', weightUnit: 'kg' },
    );
    expect(title).toContain('70');
    expect(title).toContain('kg');
  });

  it('strength: το target_weight δείχνεται στη μονάδα του χρήστη', () => {
    const title = goalTitle(
      t,
      {
        metric: 'strength',
        target: 5,
        target_reps: 5,
        target_weight: 61.23, // 135 lb
        load_mode: 'total',
        period: 'all',
        activity_key: null,
        exercise_id: null,
      },
      { exercise: 'Bench', weightUnit: 'lb' },
    );
    expect(title).toContain('135');
    expect(title).toContain('lb');
  });

  it('volume_kg: ο όγκος δείχνεται σε lb για χρήστη lb', () => {
    // 4535.92 kg = 10000 lb
    const title = goalTitle(
      t,
      { metric: 'volume_kg', target: 4535.92, period: 'week', activity_key: null, exercise_id: null },
      { exercise: 'Squat', weightUnit: 'lb' },
    );
    expect(title).toContain('10000');
    expect(title).toContain('lb');
    expect(title).not.toContain('kg');
  });

  it('volume_kg: kg για χρήστη kg', () => {
    const title = goalTitle(
      t,
      { metric: 'volume_kg', target: 5000, period: 'week', activity_key: null, exercise_id: null },
      { exercise: 'Squat', weightUnit: 'kg' },
    );
    expect(title).toContain('5000');
    expect(title).toContain('kg');
  });
});

describe('goalTitle: ποσό και περίοδος', () => {
  const title = (metric: 'sessions' | 'sets' | 'reps', target: number, period: 'week' | 'all') =>
    goalTitle(t, { metric, target, period, activity_key: null, exercise_id: null });

  it('ενικός και πληθυντικός', () => {
    expect(title('sessions', 1, 'week')).toBe('1 session / week');
    expect(title('sessions', 4, 'week')).toBe('4 sessions / week');
  });

  it('χωρίς περίοδο γράφει «συνολικά», όχι «ανά»', () => {
    expect(title('reps', 1000, 'all')).toBe('1000 reps in total');
  });
});
