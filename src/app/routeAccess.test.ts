import { describe, expect, it } from 'vitest';
import { isPublicPath, opensWithoutPlan } from './routeAccess';

describe('ποια σελίδα ανοίγει σε ποιον', () => {
  it.each([
    '/login',
    '/reset-password',
    '/legal/terms',
    '/withdraw',
    '/withdraw/',
    '/help',
    '/guide',
    '/whats-new',
    '/u/someone',
  ])('%s ανοίγει σε όλους', (path) => {
    expect(isPublicPath(path)).toBe(true);
    expect(opensWithoutPlan(path)).toBe(true);
  });

  it.each(['/plans', '/settings/account', '/feedback'])(
    '%s θέλει σύνδεση αλλά όχι συνδρομή',
    (path) => {
      expect(isPublicPath(path)).toBe(false);
      expect(opensWithoutPlan(path)).toBe(true);
    },
  );

  it.each([
    '/',
    '/calendar',
    '/settings',
    '/settings/data',
    '/admin',
    '/help/../calendar',
    '/helpful',
    '/u/',
    '/x/login',
  ])('%s θέλει συνδρομή', (path) => {
    expect(opensWithoutPlan(path)).toBe(false);
  });
});
