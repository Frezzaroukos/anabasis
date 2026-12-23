import { describe, expect, it } from 'vitest';
import { testAccount } from '../../test/render';
import { hasAccess, trialDaysLeft } from './session';
import type { Access } from './types';

const NOW = Date.parse('2026-12-23T12:00:00.000Z');
const DAY = 86_400_000;
const until = (days: number) => new Date(NOW + days * DAY).toISOString();
const withAccess = (access: Access | undefined) => testAccount({ access });

describe('hasAccess', () => {
  it.each<[string, Access | undefined, boolean]>([
    ['δοκιμή που τρέχει', { allowed: true, level: 'trial', until: until(3) }, true],
    ['για πάντα', { allowed: true, level: 'lifetime', until: null }, true],
    ['σύνδεση από παλιότερη έκδοση', undefined, true],
    ['χωρίς δίκτυο, δύο μέρες μετά τη λήξη', { allowed: true, level: 'pro', until: until(-2) }, true],
    ['χωρίς δίκτυο, τέσσερις μέρες μετά', { allowed: true, level: 'pro', until: until(-4) }, false],
    ['ο server είπε όχι', { allowed: false, level: 'expired', until: until(-1) }, false],
  ])('%s', (_, access, expected) => {
    expect(hasAccess(withAccess(access), NOW)).toBe(expected);
  });
});

describe('trialDaysLeft', () => {
  it.each([
    [14, 14],
    [2.2, 3],
    [0.1, 1],
    [-1, 1],
  ])('σε %s μέρες λέει %s', (days, shown) => {
    const access: Access = { allowed: true, level: 'trial', until: until(days) };
    expect(trialDaysLeft(withAccess(access), NOW)).toBe(shown);
  });

  it('δεν μετρά όποιον δεν είναι σε δοκιμή', () => {
    const access: Access = { allowed: true, level: 'pro', until: until(2) };
    expect(trialDaysLeft(withAccess(access), NOW)).toBeNull();
  });
});
