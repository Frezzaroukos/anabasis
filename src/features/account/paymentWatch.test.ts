import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { AccessLevel } from '@/lib/api/types';
import { createMemoryStorage } from '@/test/fakeServer';
import { testAccount } from '@/test/render';
import { startPaymentWatch, usePaymentState } from './paymentWatch';

const refreshAccount = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/auth', () => ({ refreshAccount }));

const at = (level: AccessLevel) => testAccount({ access: { allowed: true, level, until: null } });
const signedInAs = (level: AccessLevel) =>
  localStorage.setItem('anabasis.auth', JSON.stringify({ token: 't', account: at(level) }));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', createMemoryStorage());
  refreshAccount.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('επιβεβαίωση πληρωμής', () => {
  it('περιμένει ώσπου ο server να δει την πληρωμή', async () => {
    signedInAs('trial');
    startPaymentWatch();
    refreshAccount.mockResolvedValue(at('trial'));
    const { result } = renderHook(() => usePaymentState(true));
    await pass(5_000);
    expect(result.current).toBe('waiting');

    refreshAccount.mockResolvedValue(at('pro'));
    await pass(2_500);
    expect(result.current).toBe('paid');
    expect(localStorage.getItem('anabasis.checkout')).toBeNull();
  });

  it('συνδρομητής που πήρε το «για πάντα» δεν θεωρείται πληρωμένος πριν την ώρα του', async () => {
    signedInAs('pro');
    startPaymentWatch();
    refreshAccount.mockResolvedValue(at('pro'));
    const { result } = renderHook(() => usePaymentState(true));
    await pass(5_000);
    expect(result.current).toBe('waiting');

    refreshAccount.mockResolvedValue(at('lifetime'));
    await pass(2_500);
    expect(result.current).toBe('paid');
  });

  it('μετά από ενάμισι λεπτό λέει ότι αργεί, και σταματά να ρωτά', async () => {
    signedInAs('trial');
    startPaymentWatch();
    refreshAccount.mockResolvedValue(at('trial'));
    const { result } = renderHook(() => usePaymentState(true));
    await pass(95_000);
    expect(result.current).toBe('slow');
    const asked = refreshAccount.mock.calls.length;
    await pass(30_000);
    expect(refreshAccount).toHaveBeenCalledTimes(asked);
  });

  it('στο iPhone, όπου το Stripe άνοιξε αλλού, το καταλαβαίνει μόλις ξαναφανεί η σελίδα', async () => {
    signedInAs('expired');
    startPaymentWatch();
    refreshAccount.mockResolvedValue(at('expired'));
    const { result } = renderHook(() => usePaymentState(false));
    await pass(100_000);
    expect(result.current).toBe('none');

    refreshAccount.mockResolvedValue(at('lifetime'));
    document.dispatchEvent(new Event('visibilitychange'));
    await pass(0);
    expect(result.current).toBe('paid');
  });

  it('χωρίς αγορά σε εξέλιξη δεν ρωτά τίποτα', async () => {
    signedInAs('trial');
    renderHook(() => usePaymentState(false));
    await pass(10_000);
    expect(refreshAccount).not.toHaveBeenCalled();
  });
});
