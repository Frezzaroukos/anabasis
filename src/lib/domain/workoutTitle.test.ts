import { describe, expect, it } from 'vitest';
import { nextTitles } from './workoutTitle';

describe('όνομα της επόμενης προπόνησης', () => {
  it('συνεχίζει την αρίθμηση όπως τη γράφει ο χρήστης', () => {
    expect(nextTitles(['Upper (44)', 'Upper (43)', 'Πόδια #12', 'Core'], 5)).toEqual([
      'Upper (45)',
      'Πόδια #13',
      'Core',
    ]);
  });

  it('μετρά από τον μεγαλύτερο αριθμό, ακόμα κι αν οι τελευταίες δεν είχαν', () => {
    expect(nextTitles(['Upper', 'upper (9)', 'Upper (12)', 'Upper(11)'], 5)).toEqual(['Upper (13)']);
  });

  it('δεν μπερδεύει αριθμούς που είναι μέρος του ονόματος', () => {
    expect(nextTitles(['5x5', 'Push 2', '(3)', '  ', ''], 5)).toEqual(['5x5', 'Push 2', '(3)']);
  });

  it('κρατά τις πιο πρόσφατες', () => {
    expect(nextTitles(['A', 'B', 'C'], 2)).toEqual(['A', 'B']);
  });
});
