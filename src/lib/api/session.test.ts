import { describe, expect, it } from 'vitest';
import { testAccount } from '../../test/render';
import { accessState, trialDaysLeft, type AccessState } from './session';
import type { Access, Account, Subscription } from './types';

const NOW = Date.parse('2026-12-23T12:00:00.000Z');
const DAY = 86_400_000;
const until = (days: number) => new Date(NOW + days * DAY).toISOString();
const withAccess = (access: Access | undefined) => testAccount({ access });

const RENEWS: Subscription = {
  plan: 'monthly',
  status: 'active',
  cancel_at_period_end: false,
  current_period_end: null,
};
const pro = (days: number): Access => ({ allowed: true, level: 'pro', until: until(days) });
const trial = (days: number): Access => ({ allowed: true, level: 'trial', until: until(days) });
const OPEN: Access = { allowed: true, level: 'open', until: null };

/** Λογαριασμός που ο server τον είδε τελευταία φορά πριν από `days` μέρες. */
const seen = (days: number, fields: Partial<Account>) =>
  testAccount({ server_time: until(-days), checked_at: NOW - days * DAY, ...fields });

describe('accessState', () => {
  it.each<[string, Partial<Account>, AccessState]>([
    ['δοκιμή που τρέχει', seen(2, { access: trial(3) }), 'yes'],
    ['δοκιμή που τελείωσε πριν 2 μέρες', seen(5, { access: trial(-2) }), 'yes'],
    ['δοκιμή που τελείωσε πριν 4 μέρες', seen(5, { access: trial(-4) }), 'ask'],
    ['δώρο που τελείωσε πριν 4 μέρες', seen(9, { access: pro(-4), subscription: null }), 'ask'],
    [
      'συνδρομή που ανανεώνεται, 10 μέρες μετά την ανανέωση',
      seen(20, { access: pro(-10), subscription: RENEWS }),
      'yes',
    ],
    [
      'συνδρομή που ανανεώνεται, 31 μέρες μετά',
      seen(40, { access: pro(-31), subscription: RENEWS }),
      'ask',
    ],
    [
      'συνδρομή που ακυρώθηκε, 4 μέρες μετά το τέλος',
      seen(20, { access: pro(-4), subscription: { ...RENEWS, cancel_at_period_end: true } }),
      'ask',
    ],
    ['ετήσιος, τρεις μήνες χωρίς σήμα', seen(90, { access: pro(200), subscription: RENEWS }), 'yes'],
    ['ανοιχτό σε όλους, 29 μέρες', seen(29, { access: OPEN }), 'yes'],
    ['ανοιχτό σε όλους, 31 μέρες', seen(31, { access: OPEN }), 'ask'],
    ['χωρίς το πεδίο access, 31 μέρες', seen(31, { access: undefined }), 'ask'],
    ['χωρίς το πεδίο access, μόλις μπήκε', { access: undefined, checked_at: undefined }, 'yes'],
    ['για πάντα, ένας χρόνος', seen(365, { access: { ...OPEN, level: 'lifetime' } }), 'yes'],
    ['διαχειριστής, ένας χρόνος', seen(365, { access: { ...OPEN, level: 'admin' } }), 'yes'],
    ['ο server μόλις είπε όχι', seen(0, { access: { ...trial(-1), allowed: false } }), 'no'],
  ])('%s', (_, fields, expected) => {
    expect(accessState(testAccount(fields), NOW)).toBe(expected);
  });

  describe('με λάθος ρολόι στο κινητό', () => {
    const AHEAD = NOW + 40 * DAY;

    it.each([
      ['ο server μόλις είπε ναι', { checked_at: AHEAD }],
      ['το είπε πριν 2 μέρες', { checked_at: AHEAD - 2 * DAY, server_time: until(-2) }],
    ])('40 μέρες μπροστά, %s', (_, fields) => {
      expect(accessState(testAccount({ access: pro(20), ...fields }), AHEAD)).toBe('yes');
    });

    it('και η δοκιμή δείχνει τις σωστές μέρες', () => {
      const account = testAccount({ access: trial(5), server_time: until(0), checked_at: AHEAD });
      expect(trialDaysLeft(account, AHEAD)).toBe(5);
    });
  });

  it('παλιός server χωρίς ώρα: μετρά το ρολόι της συσκευής', () => {
    const account = seen(5, { access: trial(-4), server_time: undefined });
    expect(accessState(account, NOW)).toBe('ask');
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
