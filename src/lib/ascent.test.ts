import { describe, expect, it } from 'vitest';
import shapes from '@/features/ascent/shapes.json';
import { BADGES, earnedBadges, MOUNTAINS, POINTS, standing, toMeters, totalPoints } from './ascent';

const EMPTY = {
  completedWorkouts: 0,
  totalSets: 0,
  prCount: 0,
  masteredSteps: 0,
  masteredSkills: 0,
  streakDays: 0,
  longestStreakDays: 0,
};

describe('ανάβαση', () => {
  it('χωρίς προπόνηση είσαι στα 0 m, χωρίς κορυφή και χωρίς σήμα', () => {
    expect(totalPoints(EMPTY)).toBe(0);
    expect(toMeters(0)).toBe(0);
    expect(standing(0)).toMatchObject({ remainingM: 277, summits: [] });
    expect(standing(0).mountain.key).toBe('lycabettus');
    expect(earnedBadges(EMPTY)).toEqual([]);
  });

  it('κάθε πράγμα δίνει τα δικά του μέτρα', () => {
    const d = { ...EMPTY, completedWorkouts: 3, totalSets: 21, prCount: 2, masteredSteps: 4 };
    expect(totalPoints(d)).toBe(
      3 * POINTS.workout + 21 * POINTS.set + 2 * POINTS.pr + 4 * POINTS.skillStep,
    );
    expect(toMeters(totalPoints(d))).toBe(66);
    expect(toMeters(-50)).toBe(0);
  });

  it('στην κορυφή ακριβώς, αρχίζει το επόμενο βουνό', () => {
    expect(standing(276).summits).toHaveLength(0);
    const top = standing(277);
    expect(top.summits.map((m) => m.key)).toEqual(['lycabettus']);
    expect(top.mountain.key).toBe('vesuvius');
    expect(top.remainingM).toBe(1281 - 277);
  });

  it('πάνω από το Έβερεστ δεν υπάρχει άλλο βουνό', () => {
    const top = standing(12_000);
    expect(top.mountain.key).toBe('everest');
    expect(top.remainingM).toBe(0);
    expect(top.summits).toHaveLength(MOUNTAINS.length);
  });

  it('τα βουνά είναι με σειρά ύψους και όλα έχουν κορυφογραμμή', () => {
    const heights = MOUNTAINS.map((m) => m.heightM);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(Object.keys(shapes)).toEqual(MOUNTAINS.map((m) => m.key));
    for (const { layers, route } of Object.values(shapes)) {
      expect(layers).toHaveLength(4);
      expect(route).toHaveLength(41);
      expect(route.every((x, i) => i === 0 || x >= route[i - 1]!)).toBe(true);
    }
  });

  it('τα σήματα έχουν μοναδικό id και όριο που πιάνεται', () => {
    expect(new Set(BADGES.map((b) => b.id)).size).toBe(BADGES.length);
    const d = { ...EMPTY, completedWorkouts: 10, longestStreakDays: 6, prCount: 9 };
    expect(earnedBadges(d)).toEqual(['first-ascent', 'ten-sessions']);
  });
});
