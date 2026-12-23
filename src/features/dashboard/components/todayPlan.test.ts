import { describe, expect, it } from 'vitest';
import type { NextUp } from '@/lib/db/nextUp';
import type { ScheduledSession, Workout } from '@/lib/db/types';
import { todayPlan } from './todayPlan';

const workout = { id: 'w' } as Workout;
const session = (status: string) => ({ id: status, status }) as ScheduledSession;
const next = { name: 'Legs' } as NextUp;

describe('τι δείχνει η κάρτα της ημέρας', () => {
  it('ένα πράγμα, με αυτή τη σειρά', () => {
    const all = { active: workout, scheduled: [session('planned')], done: workout, next };
    expect(todayPlan(all).kind).toBe('active');
    expect(todayPlan({ ...all, active: null })).toEqual({
      kind: 'scheduled',
      session: all.scheduled[0],
    });
    expect(todayPlan({ ...all, active: null, scheduled: [] }).kind).toBe('done');
    expect(todayPlan({ active: null, scheduled: [], done: null, next })).toEqual({
      kind: 'next',
      next,
    });
    expect(todayPlan({ active: null, scheduled: [], done: null, next: null }).kind).toBe('free');
  });

  it('ό,τι έγινε ή παραλείφθηκε δεν ξαναπροτείνεται', () => {
    const scheduled = [session('done'), session('skipped')];
    expect(todayPlan({ active: null, scheduled, done: null, next }).kind).toBe('next');
  });
});
