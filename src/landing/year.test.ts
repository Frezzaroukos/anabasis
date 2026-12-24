import { describe, expect, it } from 'vitest';
import { standing } from '@/lib/ascent';
import { COPY } from './copy';
import { SETS, yearOf } from './year';

describe('ένας χρόνος στα βουνά', () => {
  it('μετρά με τους κανόνες της εφαρμογής: 10 m η προπόνηση, μισό το σετ', () => {
    const year = yearOf(3);
    expect(SETS).toBe(16);
    expect(year[0]).toBe(3 * (10 + 8));
    expect(year).toHaveLength(52);
    expect(year.at(-1)).toBe(2808);
  });

  it('κάθε επιλογή ανεβαίνει ένα βουνό και έχει επόμενο, ώστε η πρόταση να στέκει', () => {
    for (let perWeek = 1; perWeek <= 6; perWeek++) {
      const { summits, remainingM } = standing(yearOf(perWeek).at(-1)!);
      expect(summits.length).toBeGreaterThan(0);
      expect(remainingM).toBeGreaterThan(0);
    }
  });

  it.each(['en', 'el'] as const)('τα ονόματα είναι οκτώ και στις δύο μορφές τους (%s)', (language) => {
    const { names, climbed } = COPY[language].mountains;
    expect(names).toHaveLength(8);
    expect(climbed).toHaveLength(8);
  });
});
