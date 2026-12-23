import { describe, expect, it } from 'vitest';
import { CHART_RANGE_DAYS, dateAxis } from './timeRange';

/**
 * Καθαρές συναρτήσεις που οδηγούν το domain + tick density των Progress
 * charts (ARCHITECTURE-V4 §7 W-D) — testable χωρίς rendering.
 */
describe('CHART_RANGE_DAYS', () => {
  it('κάθε επιλογή έχει αύξουσα σειρά μέρες, 1M ο πιο κοντινός ορίζοντας', () => {
    expect(CHART_RANGE_DAYS['1M']).toBeLessThan(CHART_RANGE_DAYS['3M']);
    expect(CHART_RANGE_DAYS['3M']).toBeLessThan(CHART_RANGE_DAYS['6M']);
    expect(CHART_RANGE_DAYS['6M']).toBeLessThan(CHART_RANGE_DAYS['1Y']);
    expect(CHART_RANGE_DAYS['1Y']).toBeLessThan(CHART_RANGE_DAYS.ALL);
  });
});

describe('dateAxis', () => {
  const label = (days: string[], day: string) =>
    dateAxis(days.map((date) => ({ date }))).tickFormatter(day);

  it('γράφει μέρα και μήνα με γράμματα, όχι 08-20', () => {
    expect(label(['2026-08-20', '2026-09-20'], '2026-08-20')).toBe('Aug 20');
  });

  it('περνά σε μήνα και έτος μόνο όταν τα σημεία απλώνονται πάνω από χρόνο', () => {
    expect(label(['2025-06-01', '2026-08-20'], '2026-08-20')).toBe('Aug 2026');
    expect(label(['2026-01-02', '2026-12-30'], '2026-12-30')).toBe('Dec 30');
  });

  it('δέχεται άλλο κλειδί και άδεια λίστα', () => {
    expect(dateAxis([{ weekStart: '2026-08-17' }], 'weekStart').dataKey).toBe('weekStart');
    expect(dateAxis([]).tickFormatter('2026-08-20')).toBe('Aug 20');
  });
});
