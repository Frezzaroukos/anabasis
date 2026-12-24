import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage } from '../../test/fakeServer';
import {
  readPendingCode,
  rememberNext,
  safePath,
  savePendingCode,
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
  const asked = { email: 'a@example.com', requestId: 'ask-1' };

  it('μένει όσο ισχύει ο κωδικός', () => {
    savePendingCode(asked, 0);
    expect(readPendingCode(9 * 60_000)).toEqual(asked);
    expect(readPendingCode(10 * 60_000)).toBeNull();
  });

  it('χωρίς το αίτημα που τον ζήτησε δεν ωφελεί: ξεκινά από την αρχή', () => {
    const saved = { email: 'a@example.com', until: Date.now() + 60_000 };
    localStorage.setItem('anabasis.login.pending', JSON.stringify(saved));
    expect(readPendingCode()).toBeNull();
  });

  it('ξεχνιέται όταν το ζητήσει η σελίδα, ή αν έχει χαλάσει', () => {
    savePendingCode(asked);
    savePendingCode(null);
    expect(readPendingCode()).toBeNull();
    localStorage.setItem('anabasis.login.pending', '{χαλασμένο');
    expect(readPendingCode()).toBeNull();
  });
});
