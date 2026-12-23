import { describe, expect, it } from 'vitest';
import { MOUNTAINS } from '@/lib/ascent';
import { altitudesOf, HEIGHT, pointAt, stairPath, SUMMIT, WIDTH } from './route';

const day = (day: string, points: number) => ({ day, points });

describe('διαδρομή στο βουνό', () => {
  it('το ύψος στην εικόνα είναι ανάλογο με τα μέτρα, σε κάθε βουνό', () => {
    for (const { key } of MOUNTAINS) {
      expect(pointAt(key, 0).y).toBe(HEIGHT);
      expect(pointAt(key, 1).y).toBeCloseTo(HEIGHT * (1 - SUMMIT), 6);
      expect(pointAt(key, 0.5).y).toBeCloseTo((pointAt(key, 0).y + pointAt(key, 1).y) / 2, 6);
      let x = -1;
      for (let i = 0; i <= 100; i++) {
        const p = pointAt(key, i / 100);
        expect(p.x).toBeGreaterThanOrEqual(x);
        expect(p.x).toBeLessThanOrEqual(WIDTH);
        x = p.x;
      }
    }
  });

  it('έξω από τα όρια μένει στη βάση ή στην κορυφή', () => {
    expect(pointAt('everest', -1)).toEqual(pointAt('everest', 0));
    expect(pointAt('everest', 3)).toEqual(pointAt('everest', 1));
  });

  it('οι μέρες αθροίζονται ως το σημερινό υψόμετρο', () => {
    expect(altitudesOf(655, [day('a', 300), day('b', 355)])).toEqual([30, 65]);
    expect(altitudesOf(1000, [day('a', 300)])).toEqual([100]);
    expect(altitudesOf(0, [])).toEqual([]);
  });

  it('κάθε μέρα είναι ένα οριζόντιο και ένα κάθετο κομμάτι', () => {
    const path = stairPath('psiloritis', 2456, 0, [30, 65, 65, 90]);
    expect(path.match(/H/g)).toHaveLength(3);
    expect(path.match(/V/g)).toHaveLength(3);
    expect(path.startsWith('M')).toBe(true);
  });

  it('από ένα υψόμετρο και πάνω ζωγραφίζει μόνο τα καινούργια σκαλιά', () => {
    const path = stairPath('psiloritis', 2456, 65, [30, 65, 90]);
    expect(path.match(/V/g)).toHaveLength(1);
    const from = pointAt('psiloritis', 65 / 2456);
    expect(path.startsWith(`M${from.x.toFixed(1)} ${from.y.toFixed(1)}`)).toBe(true);
  });
});
