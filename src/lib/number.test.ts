import { describe, expect, it } from 'vitest';
import { formatNumber } from './number';

describe('formatNumber', () => {
  it.each([
    [0, '0'],
    [82.5, '82.5'],
    [1200, '1200'],
    [9999.999, '10000'],
    [12345, '12\u202f345'],
    [12345.5, '12\u202f345.5'],
    [1234567, '1\u202f234\u202f567'],
    [-12345, '-12\u202f345'],
    [0.1 + 0.2, '0.3'],
  ])('%s → %s', (value, shown) => {
    expect(formatNumber(value)).toBe(shown);
  });
});
