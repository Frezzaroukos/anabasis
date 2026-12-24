import { POINTS, toMeters } from '@/lib/ascent';

/** Όσα σετ έχει μια συνηθισμένη προπόνηση: τέσσερις ασκήσεις από τέσσερα. */
export const SETS = 16;
const WEEKS = 52;

/** Το υψόμετρο στο τέλος κάθε εβδομάδας, με τους κανόνες της εφαρμογής. */
export function yearOf(perWeek: number): number[] {
  const week = perWeek * (POINTS.workout + SETS * POINTS.set);
  return Array.from({ length: WEEKS }, (_, i) => toMeters(week * (i + 1)));
}
