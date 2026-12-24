import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { NetworkError } from '@/lib/api/client';
import type { Account } from '@/lib/api/types';
import type { Workout } from '@/lib/db/types';
import { useToast } from '@/components/ui/toast-context';
import { renderAt, testAccount } from '@/test/render';
import { RootLayout } from './RootLayout';

const state = vi.hoisted(() => ({
  account: null as Account | null,
  active: null as Partial<Workout> | null,
  installed: false,
}));

vi.mock('@/lib/api/session', async (original) => ({
  ...(await original<typeof import('@/lib/api/session')>()),
  useAccount: () => state.account,
}));
const refreshAccount = vi.hoisted(() => vi.fn());
const agreeToTerms = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/auth', () => ({ refreshAccount, agreeToTerms }));
vi.mock('@/hooks/useActiveWorkout', () => ({ useActiveWorkout: () => state.active }));
vi.mock('@/app/useSessionServices', () => ({ useSessionServices: () => {} }));
vi.mock('@/app/routeAccess', async (original) => ({
  ...(await original<typeof import('@/app/routeAccess')>()),
  isInstalledApp: () => state.installed,
}));
vi.mock('./AppShell', () => ({ AppShell: () => <p>η εφαρμογή</p> }));
vi.mock('@/features/account/PlansPage', () => ({ PlansPage: () => <p>τα πλάνα</p> }));
vi.mock('@/features/workout/components/ActiveWorkoutView', () => ({
  ActiveWorkoutView: () => <p>η καταγραφή</p>,
}));

const originalLocation = window.location;

beforeEach(() => {
  Object.assign(state, { account: null, active: null, installed: false });
  // @ts-expect-error -- ελέγχουμε πού θα πήγαινε ο browser
  delete window.location;
  window.location = { ...originalLocation, replace: vi.fn() } as unknown as Location;
});

afterEach(() => {
  window.location = originalLocation;
  vi.unstubAllGlobals();
});

/** Μια σελίδα που δείχνει ειδοποιήσεις, όπως ο λογαριασμός: πρέπει να ανοίγει σε κάθε πλαίσιο. */
function Page() {
  useToast();
  return <p>η σελίδα</p>;
}

function open(path: string) {
  renderAt(
    path,
    <Routes>
      <Route path="/" element={<RootLayout />}>
        <Route path="login" element={<p>σύνδεση</p>} />
        <Route path="*" element={<Page />} />
      </Route>
    </Routes>,
  );
}
const at = () => screen.getByTestId('location').textContent;
const expired = () =>
  testAccount({ access: { allowed: false, level: 'expired', until: '2026-12-01T00:00:00.000Z' } });

describe('επισκέπτης', () => {
  it('στη ρίζα βλέπει το landing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response()));
    open('/');
    await waitFor(() => expect(window.location.replace).toHaveBeenCalledWith('/en/'));
  });

  it('στην εγκατεστημένη εφαρμογή βλέπει τη σύνδεση, όχι διαφήμιση', () => {
    state.installed = true;
    open('/');
    expect(at()).toBe('/login');
    expect(window.location.replace).not.toHaveBeenCalled();
  });

  it('χωρίς δίκτυο βλέπει τη σύνδεση: το landing δεν υπάρχει στη συσκευή', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    open('/');
    await waitFor(() => expect(at()).toBe('/login'));
    expect(window.location.replace).not.toHaveBeenCalled();
  });

  it('από κλειδωμένη σελίδα πάει στη σύνδεση και θυμάται πού ήθελε να πάει', () => {
    open('/calendar?day=2026-12-23');
    expect(at()).toBe('/login?next=%2Fcalendar%3Fday%3D2026-12-23');
    expect(screen.queryByText('η εφαρμογή')).toBeNull();
  });

  it('διαβάζει τις δημόσιες σελίδες', async () => {
    open('/legal/terms');
    expect(await screen.findByText('η σελίδα')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Withdraw from contract here' })).toBeTruthy();
  });
});

describe('πριν δεχτεί τους Όρους', () => {
  const box = () => screen.findByRole<HTMLInputElement>('checkbox', { name: /16 or older/ });
  beforeEach(() => {
    agreeToTerms.mockReset().mockResolvedValue(undefined);
    state.account = testAccount({ agreed_at: null });
  });

  it('βλέπει μόνο την ερώτηση, ατσεκάριστη, σε όποια σελίδα κι αν πάει', async () => {
    open('/calendar');
    expect((await box()).checked).toBe(false);
    expect(screen.queryByText('η εφαρμογή')).toBeNull();
    expect(screen.queryByText('η σελίδα')).toBeNull();
  });

  it('χωρίς το κουτί δεν προχωρά, με το κουτί το μαθαίνει ο server', async () => {
    open('/');
    const go = await screen.findByRole('button', { name: 'Continue' });
    fireEvent.click(go);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(agreeToTerms).not.toHaveBeenCalled();

    fireEvent.click(await box());
    fireEvent.click(go);
    await waitFor(() => expect(agreeToTerms).toHaveBeenCalledOnce());
  });

  it('αν ο server δεν απαντά, το λέει και τον αφήνει να ξαναδοκιμάσει', async () => {
    agreeToTerms.mockRejectedValueOnce(new NetworkError('offline'));
    open('/');
    fireEvent.click(await box());
    const go = screen.getByRole<HTMLButtonElement>('button', { name: 'Continue' });
    fireEvent.click(go);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(go.disabled).toBe(false);
  });

  it.each(['/legal/terms', '/legal/privacy', '/settings/account'])('διαβάζει το %s', async (path) => {
    open(path);
    expect(await screen.findByText('η σελίδα')).toBeTruthy();
  });

  it('τελειώνει πρώτα την προπόνηση που έχει ανοιχτή', async () => {
    state.active = { id: 'w', created_at: new Date().toISOString() };
    open('/');
    expect(await screen.findByText('η καταγραφή')).toBeTruthy();
  });

  it('σύνδεση που αποθηκεύτηκε πριν υπάρξει το πεδίο δεν κλειδώνει κανέναν έξω', () => {
    state.account = testAccount();
    open('/');
    expect(screen.getByText('η εφαρμογή')).toBeTruthy();
  });
});

describe('συνδεδεμένος', () => {
  it('με πρόσβαση μπαίνει στην εφαρμογή', () => {
    state.account = testAccount({ access: { allowed: true, level: 'lifetime', until: null } });
    open('/calendar');
    expect(screen.getByText('η εφαρμογή')).toBeTruthy();
  });

  it('χωρίς πρόσβαση βλέπει τα πλάνα, σε όποια σελίδα κι αν πάει', async () => {
    state.account = expired();
    open('/calendar');
    expect(await screen.findByText('τα πλάνα')).toBeTruthy();
    expect(screen.queryByText('η εφαρμογή')).toBeNull();
  });

  it('χωρίς πρόσβαση ανοίγει ακόμα τον λογαριασμό του', async () => {
    state.account = expired();
    open('/settings/account');
    expect(await screen.findByText('η σελίδα')).toBeTruthy();
  });

  it('μετά από καιρό χωρίς δίκτυο βλέπει ότι χρειάζεται σύνδεση', async () => {
    const longAgo = Date.now() - 40 * 86_400_000;
    state.account = testAccount({ checked_at: longAgo, access: { allowed: true, level: 'open', until: null } });
    open('/calendar');
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('heading', { name: 'Connect for a moment' })).toBeTruthy();
    expect(screen.queryByText('η εφαρμογή')).toBeNull();

    refreshAccount.mockRejectedValueOnce(new NetworkError('offline'));
    fireEvent.click(retry);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(refreshAccount).toHaveBeenCalledOnce();
  });

  it.each([
    [1, 'η καταγραφή'],
    [7, 'τα πλάνα'],
  ])('προπόνηση που άνοιξε πριν %s ώρες: μόνο %s', async (hours, shown) => {
    state.account = expired();
    state.active = { created_at: new Date(Date.now() - hours * 3_600_000).toISOString() };
    open('/');
    expect(await screen.findByText(shown)).toBeTruthy();
    expect(screen.queryByText('η εφαρμογή')).toBeNull();
  });

  it('και με ανοιχτή προπόνηση φτάνει στα πλάνα και στον λογαριασμό του', async () => {
    state.account = expired();
    state.active = { created_at: new Date().toISOString() };
    open('/plans');
    expect(await screen.findByText('η σελίδα')).toBeTruthy();
  });
});
