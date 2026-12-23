import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage } from '../../test/fakeServer';
import {
  readPendingEmail,
  rememberNext,
  safePath,
  savePendingEmail,
  takeNext,
} from './signInFlow';

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  vi.stubGlobal('sessionStorage', createMemoryStorage());
});

const query = (value: string) => new URLSearchParams(value);

describe('προορισμός μετά την είσοδο', () => {
  it.each([
    null,
    '',
    'calendar',
    'https://evil.example',
    '//',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    '/a/..//evil.example',
  ])('απορρίπτει το %j', (path) => expect(safePath(path)).toBeNull());

  it('θυμάται το πλάνο του landing ως την επιστροφή από το Google, μία φορά', () => {
    rememberNext(query('plan=founding'));
    expect(takeNext()).toBe('/plans?buy=founding');
    expect(takeNext()).toBe('/');
  });

  it('επιστρέφει στη σελίδα που ζήτησε είσοδο', () => {
    rememberNext(query('next=%2Fcalendar%3Fday%3D2026-12-23'));
    expect(takeNext()).toBe('/calendar?day=2026-12-23');
  });

  it('δεν στέλνει ποτέ σε ξένη διεύθυνση', () => {
    rememberNext(query('next=%2F%2Fevil.example'));
    expect(takeNext()).toBe('/');
    sessionStorage.setItem('anabasis.login.next', '//evil.example');
    expect(takeNext()).toBe('/');
  });
});

describe('email που περιμένει κωδικό', () => {
  it('μένει όσο ισχύει ο κωδικός', () => {
    savePendingEmail('a@example.com', 0);
    expect(readPendingEmail(9 * 60_000)).toBe('a@example.com');
    expect(readPendingEmail(10 * 60_000)).toBeNull();
  });

  it('ξεχνιέται όταν το ζητήσει η σελίδα, ή αν έχει χαλάσει', () => {
    savePendingEmail('a@example.com');
    savePendingEmail(null);
    expect(readPendingEmail()).toBeNull();
    localStorage.setItem('anabasis.login.pending', '{χαλασμένο');
    expect(readPendingEmail()).toBeNull();
  });
});
