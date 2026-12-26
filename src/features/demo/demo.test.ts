import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, readStoredAuth } from '@/lib/api/client';
import { accessState } from '@/lib/api/session';
import { needsAccount } from '@/lib/demo';
import { createMemoryStorage } from '@/test/fakeServer';
import { answerDemo } from './api';
import { USER_ID } from './rows';

const script = readFileSync('public/demo-init.js', 'utf8');
let real: Storage;
const open = (path: string) => {
  window.history.replaceState(null, '', path);
  // Όπως το τρέχει ο browser: πριν από την εφαρμογή, σαν απλό script.
  new Function(script)();
};

beforeEach(() => {
  real = createMemoryStorage();
  vi.stubGlobal('localStorage', real);
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('η μνήμη του παραδείγματος', () => {
  it('δεν αγγίζει τη συσκευή, και φέρνει μόνο γλώσσα και εμφάνιση', () => {
    real.setItem('sa.lang', 'el');
    real.setItem('anabasis.auth', 'someone real');
    open('/demo/calendar');
    expect(window.localStorage).not.toBe(real);
    expect(window.localStorage.getItem('sa.lang')).toBe('el');
    expect(readStoredAuth()?.account).toMatchObject({ id: USER_ID, display_name: 'Νίκη' });
    window.localStorage.clear();
    window.localStorage.setItem('anabasis.activeProfile', 'x');
    expect(real.getItem('anabasis.auth')).toBe('someone real');
    expect(real.getItem('anabasis.activeProfile')).toBeNull();
  });

  it('ο λογαριασμός του ανοίγει χωρίς ερώτηση για όρους ή πλάνο', () => {
    open('/demo');
    const account = readStoredAuth()!.account;
    expect(account.agreed_at).toBeTruthy();
    expect(accessState(account)).toBe('yes');
  });

  it.each(['/', '/login', '/demonstration', '/x/demo'])('στο %s δεν κάνει τίποτα', (path) => {
    open(path);
    expect(window.localStorage).toBe(real);
  });
});

describe('χωρίς server', () => {
  it('η παρέα υπάρχει και ανοίγει', () => {
    const [first] = answerDemo('/social/friends', 'GET') as { username: string }[];
    expect(answerDemo(`/social/user/${first!.username}`, 'GET')).toMatchObject(first!);
  });

  it.each([
    ['/social/requests', 'POST'],
    ['/social/profile', 'POST'],
    ['/social/invite', 'GET'],
    ['/billing/checkout', 'POST'],
  ] as const)('το %s θέλει αληθινό λογαριασμό', (path, method) => {
    expect(() => answerDemo(path, method)).toThrow(ApiError);
  });

  it.each(['/settings/account', '/plans', '/admin', '/code/GIFT', '/i/abc'])('%s δεν ανοίγει', (path) => {
    expect(needsAccount(path)).toBe(true);
  });
  it.each(['/', '/calendar', '/settings', '/settings/data', '/friends'])('%s ανοίγει', (path) => {
    expect(needsAccount(path)).toBe(false);
  });
});
