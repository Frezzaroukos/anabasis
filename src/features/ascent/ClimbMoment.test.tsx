import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import type { Ascent } from '@/lib/db/ascent';
import { renderAt } from '@/test/render';
import { ClimbMoment } from './ClimbMoment';
import { weekOf } from './week';

const ascent = (points: number, days: Ascent['days']) =>
  ({ points, altitudeM: Math.floor(points / 10), days }) as Ascent;

describe('αμέσως μετά την προπόνηση', () => {
  it('λέει πόσο ανέβηκες και πού βρίσκεσαι', () => {
    const days = [{ day: '2026-12-01', points: 300 }, { day: '2026-12-03', points: 260 }];
    renderAt('/', <ClimbMoment ascent={ascent(560, days)} day="2026-12-03" onPicture={() => {}} />);
    expect(screen.getByRole('status').textContent).toContain('+26 m');
    expect(screen.getByText('You are at 56 m, Lycabettus.')).toBeTruthy();
  });

  it('όταν περνάς κορυφή, η είδηση είναι η κορυφή', () => {
    const days = [{ day: '2026-12-01', points: 2600 }, { day: '2026-12-03', points: 300 }];
    renderAt('/', <ClimbMoment ascent={ascent(2900, days)} day="2026-12-03" onPicture={() => {}} />);
    expect(screen.getByText('You reached the summit of Lycabettus.')).toBeTruthy();
  });
});

describe('η εβδομάδα', () => {
  it('Δευτέρα ως Κυριακή, με μηδέν όπου δεν προπονήθηκες', () => {
    const week = weekOf(new Date(2026, 11, 24, 1), [
      { day: '2026-12-20', points: 999 },
      { day: '2026-12-22', points: 280 },
    ]);
    expect(week.map((d) => d.key)).toEqual([21, 22, 23, 24, 25, 26, 27].map((d) => `2026-12-${d}`));
    expect(week.map((d) => d.points)).toEqual([0, 280, 0, 0, 0, 0, 0]);
  });
});
