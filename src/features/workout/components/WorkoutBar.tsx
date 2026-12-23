import { ChevronUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useWorkoutSets } from '@/hooks/useWorkoutSets';
import { localDay } from '@/lib/db/queries';
import type { Workout } from '@/lib/db/types';
import { formatRecentDay } from '@/lib/format';
import { formatRest, useRestTimer } from '../restTimer';

/** Η προπόνηση μένει ανοιχτή όσο κοιτάς άλλη σελίδα· ένα πάτημα σε γυρίζει σε αυτήν. */
export function WorkoutBar({ workout }: { workout: Workout }) {
  const { t } = useTranslation();
  const sets = useWorkoutSets(workout.id)?.length ?? 0;
  const { endsAt, finished, remaining } = useRestTimer();
  const day = localDay(new Date(workout.started_at));

  const state =
    endsAt != null
      ? `${t('workout.rest.restingShort')} ${formatRest(remaining)}`
      : finished
        ? t('workout.rest.over')
        : day === localDay()
          ? t('workout.inProgress')
          : formatRecentDay(day);

  return (
    <aside
      aria-label={t('workout.inProgress')}
      className="fixed inset-x-0 bottom-(--tabs) z-40 md:inset-x-auto md:bottom-6 md:right-6 md:w-80"
    >
      <Link
        to="/workout/active"
        className="flex h-13 items-center gap-3 border-t border-border/60 bg-elevated px-5 shadow-elevated transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:rounded-xl md:border md:px-4"
      >
        <span
          className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {workout.workout_type || t('workout.active')}
          </span>
          <span className="block truncate text-xs tabular-nums text-muted-foreground">
            {[state, sets > 0 && t('workout.summary.sets', { count: sets })]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-primary">
          {t('workout.continue')}
          <ChevronUp className="h-4 w-4" aria-hidden />
        </span>
      </Link>
    </aside>
  );
}
