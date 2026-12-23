import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight } from 'lucide-react';
import { db } from '@/lib/db';
import { listActivities, listCompletedWorkouts } from '@/lib/db/queries';
import { SectionTitle } from '@/components/ui/Section';
import { relativeDayLabel } from './relativeDay';
import { formatNumber } from '@/lib/number';

/**
 * Η τελευταία ολοκληρωμένη προπόνηση, καρφιτσωμένη στη ζώνη «σήμερα».
 * Ένα πάτημα ανοίγει τη λεπτομέρεια — δεν χρειάζεται να κατέβεις στα «Πρόσφατα».
 */
export function LastWorkoutCard() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'en';
  const last = useLiveQuery(async () => {
    const [workout] = await listCompletedWorkouts();
    if (!workout) return null;
    const sets = await db.sets.where('workout_id').equals(workout.id).toArray();
    const activity = (await listActivities(true)).find((a) => a.key === workout.activity_kind);
    return {
      ...workout,
      name: workout.workout_type?.trim() || (activity?.label ?? workout.activity_kind),
      setCount: sets.filter((set) => set.deleted_at == null).length,
    };
  }, []);

  if (last === undefined) {
    return (
      <section className="rounded-xl bg-card p-4">
        <SectionTitle>{t('dashboard.lastWorkout')}</SectionTitle>
        <div className="h-13 animate-pulse rounded-lg bg-muted/30" />
      </section>
    );
  }
  if (!last) return null;

  const when = relativeDayLabel(last.started_at, t, locale);
  const mins = last.duration_seconds != null ? Math.round(last.duration_seconds / 60) : null;
  const meta = [
    when,
    last.distance_km != null ? `${formatNumber(last.distance_km)} km` : null,
    mins != null && mins > 0 ? `${mins}′` : null,
    last.setCount > 0 ? t('workout.summary.sets', { count: last.setCount }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="rounded-xl bg-card p-4">
      <SectionTitle>{t('dashboard.lastWorkout')}</SectionTitle>
      <Link
        to={`/history/${last.id}`}
        className="-mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 ring-offset-background transition-colors hover:bg-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{last.name}</span>
          <span className="block text-xs text-muted-foreground tabular-nums">{meta}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </section>
  );
}
