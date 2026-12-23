import type { NextUp } from '@/lib/db/nextUp';
import type { ScheduledSession, Workout } from '@/lib/db/types';

export type TodayPlan =
  | { kind: 'active' }
  | { kind: 'scheduled'; session: ScheduledSession }
  | { kind: 'done' }
  | { kind: 'next'; next: NextUp }
  | { kind: 'free' };

/**
 * Ένα πράγμα τη φορά: ό,τι τρέχει, μετά ό,τι προγραμμάτισε ο ίδιος, μετά ό,τι έκανε ήδη
 * σήμερα, μετά ό,τι σειρά έχει στο πρόγραμμά του. Χωρίς τίποτα από αυτά, κενή προπόνηση.
 */
export function todayPlan({
  active,
  scheduled,
  done,
  next,
}: {
  active: Workout | null;
  scheduled: readonly ScheduledSession[];
  done: Workout | null;
  next: NextUp | null;
}): TodayPlan {
  if (active) return { kind: 'active' };
  const session = scheduled.find((s) => s.status === 'planned');
  if (session) return { kind: 'scheduled', session };
  if (done) return { kind: 'done' };
  if (next) return { kind: 'next', next };
  return { kind: 'free' };
}
