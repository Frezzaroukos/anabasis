import { describe, expect, it } from 'vitest';
import { parseDayKey } from './calendarMath';

describe('parseDayKey', () => {
  it('χτίζει την ημερομηνία σε ΤΟΠΙΚΟ χρόνο (όχι UTC off-by-one)', () => {
    const d = parseDayKey('2026-08-15');
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(7);
    expect(d.getDate()).toBe(15);
    expect(d.getHours()).toBe(0);
  });

  it('αντέχει μήνα/μέρα με μία ψηφίο', () => {
    const d = parseDayKey('2026-01-05');
    expect(d.getMonth()).toBe(0);
    expect(d.getDate()).toBe(5);
  });
});
