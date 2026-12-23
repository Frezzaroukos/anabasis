import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCountUp } from './useCountUp';

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('useCountUp', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
  });
  afterEach(() => vi.useRealTimers());

  const start = (target: number, decimals = 0) =>
    renderHook(({ to }) => useCountUp(to, 450, decimals), { initialProps: { to: target } });

  it('φτάνει στον ακριβή αριθμό, όχι στον στρογγυλεμένο της κίνησης', () => {
    const hook = start(0, 1);
    hook.rerender({ to: 82.25 });
    advance(200);
    expect(hook.result.current).toBeGreaterThan(0);
    expect(hook.result.current).toBeLessThan(82.25);
    advance(500);
    expect(hook.result.current).toBe(82.25);
  });

  it('όταν ο στόχος γυρίσει πίσω στη μέση της κίνησης, δεν μένει ενδιάμεσος αριθμός', () => {
    const hook = start(10);
    hook.rerender({ to: 20 });
    advance(200);
    expect(hook.result.current).toBeGreaterThan(10);
    hook.rerender({ to: 10 });
    advance(1000);
    expect(hook.result.current).toBe(10);
  });

  it('νέος στόχος στη μέση συνεχίζει από εκεί που είναι, δεν γυρίζει στην αρχή', () => {
    const hook = start(0);
    hook.rerender({ to: 100 });
    advance(200);
    const midway = hook.result.current;
    hook.rerender({ to: 200 });
    advance(20);
    expect(hook.result.current).toBeGreaterThanOrEqual(midway);
    advance(1000);
    expect(hook.result.current).toBe(200);
  });
});
