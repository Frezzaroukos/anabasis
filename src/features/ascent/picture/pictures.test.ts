import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { Ascent } from '@/lib/db/ascent';
import { lightAt } from './light';
import { dayShot, todayShot } from './pictures';

/** Αντί για μετάφραση, το κλειδί και οι τιμές του. */
const t = ((key: string, values: Record<string, unknown> = {}) =>
  [key.split('.').at(-1), ...Object.values(values)].join(' ')) as unknown as TFunction;

const ascent = (days: [day: string, meters: number][], base = 0): Ascent => {
  const points = 10 * (base + days.reduce((sum, [, meters]) => sum + meters, 0));
  return {
    points,
    altitudeM: points / 10,
    days: days.map(([day, meters]) => ({ day, points: meters * 10 })),
    completedWorkouts: days.length,
  } as Ascent;
};

describe('η εικόνα μιας προπόνησης', () => {
  const climb = ascent([['2026-12-01', 200], ['2026-12-03', 90], ['2026-12-05', 30]]);

  it('δείχνει το υψόμετρο εκείνης της μέρας, όχι το σημερινό', () => {
    const shot = dayShot(t, climb, '2026-12-01')!;
    expect(shot.mountain.key).toBe('lycabettus');
    expect(shot.altitudeM).toBe(200);
    expect(shot.altitudes).toEqual([200]);
    expect(shot.caption.headline).toBe('+200 m');
    expect(shot.caption.lines).toEqual(['place lycabettus 200 277']);
  });

  it('τη μέρα της κορυφής, τίτλος είναι το βουνό που τελείωσε', () => {
    const shot = dayShot(t, climb, '2026-12-03')!;
    expect(shot.mountain.key).toBe('lycabettus');
    expect(shot.altitudeM).toBe(277);
    expect(shot.caption.headline).toBe('lycabettus');
    expect(shot.caption.lines).toEqual(['summit 277', '+90 m']);
  });

  it('γράφει κιλά μόνο όταν ζητηθεί το ρεκόρ', () => {
    const record = { exercise: 'Weighted Pull-ups', kind: 'Max weight', value: '30 kg' };
    const plain = dayShot(t, climb, '2026-12-05')!;
    expect(JSON.stringify(plain.caption)).not.toContain('kg');
    const shown = dayShot(t, climb, '2026-12-05', record)!;
    expect(shown.caption).toMatchObject({ headline: '30 kg', lines: ['Weighted Pull-ups', 'Max weight'] });
  });

  it('μέρα χωρίς προπόνηση δεν έχει εικόνα', () => {
    expect(dayShot(t, climb, '2026-12-02')).toBeNull();
  });
});

describe('η εικόνα του προφίλ', () => {
  it('λέει πόσο μένει ως την κορυφή', () => {
    const shot = todayShot(t, ascent([['2026-12-01', 200]]), '2026-12-26');
    expect(shot.caption.headline).toBe('200 m');
    expect(shot.caption.lines).toEqual(['toSummit lycabettus 77', 'workouts 1 1']);
  });

  it('πάνω από το Έβερεστ το σημείο μένει στην κορυφή', () => {
    const above = ascent([['2026-12-01', 40]], 9000);
    const shot = todayShot(t, above, '2026-12-26');
    expect(shot.altitudeM).toBe(8849);
    expect(shot.caption.headline).toBe('9040 m');
    expect(shot.caption.lines[0]).toBe('above everest');
    expect(dayShot(t, above, '2026-12-01')!.caption.lines).toEqual(['above everest']);
  });
});

it.each([[4, 'night'], [5, 'dawn'], [8, 'day'], [16, 'day'], [17, 'dusk'], [20, 'night'], [23, 'night']])(
  'στις %i το φως είναι %s',
  (hour, light) => expect(lightAt(new Date(2026, 11, 26, hour))).toBe(light),
);
