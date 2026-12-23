import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Play } from 'lucide-react';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';
import { Button } from '@/components/ui/button';
import { getNextUp } from '@/lib/db/nextUp';
import {
  listCompletedWorkouts,
  localDay,
  startAdHocWorkout,
  startWorkoutFromProgram,
  startWorkoutFromProgramDay,
} from '@/lib/db/queries';
import { listScheduledForDay, startScheduledSession } from '@/lib/db/scheduledSessions';
import { toMeters } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { todayPlan } from './todayPlan';

/** Τι έχει η μέρα, με ένα κουμπί. Τι δείχνει το αποφασίζει το `todayPlan`. */
export function TodayCard({ todayPoints }: { todayPoints: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const today = localDay();
  const active = useActiveWorkout();
  const data = useLiveQuery(async () => {
    const [scheduled, next, [last]] = await Promise.all([
      listScheduledForDay(today),
      getNextUp(),
      listCompletedWorkouts(),
    ]);
    const done = last && localDay(new Date(last.started_at)) === today ? last : null;
    return { scheduled, next, done, isFirst: !last };
  }, [today]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  if (active === undefined || data === undefined) return <div className="h-13" aria-hidden />;
  const plan = todayPlan({ active, ...data });

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const started =
        plan.kind === 'scheduled'
          ? await startScheduledSession(plan.session)
          : plan.kind === 'next'
            ? await (plan.next.dayId
                ? startWorkoutFromProgramDay(plan.next.dayId)
                : startWorkoutFromProgram(plan.next.programId))
            : await startAdHocWorkout('strength');
      if (started) navigate('/workout/active');
      else setError(true);
    } finally {
      setBusy(false);
    }
  };

  const { title, detail } = {
    active: () => ({
      title: active?.workout_type?.trim() || t('workout.active'),
      detail: t('today.running'),
    }),
    scheduled: () => ({
      title: plan.kind === 'scheduled' ? plan.session.title : '',
      detail: t('today.scheduled'),
    }),
    done: () => ({
      title: t('today.done', { meters: formatNumber(toMeters(todayPoints)) }),
      detail: data.next ? t('today.nextUp', { name: data.next.name }) : t('today.rest'),
    }),
    next: () => ({
      title: data.next?.name ?? '',
      detail: `${t('calendar.dayExercises', { count: data.next?.exercises ?? 0 })} · ${data.next?.programName}`,
    }),
    free: () =>
      data.isFirst
        ? { title: t('today.first'), detail: t('today.firstHint') }
        : { title: t('today.free'), detail: t('today.freeHint') },
  }[plan.kind]();

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="line-clamp-2 font-display text-[1.4rem] font-bold leading-[1.12] tracking-tight">
            {title}
          </p>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">{detail}</p>
        </div>
        {plan.kind === 'active' ? (
          <Button asChild size="lg">
            <Link to="/workout/active">
              <Play className="h-4 w-4 fill-current" aria-hidden />
              {t('dashboard.continue')}
            </Link>
          </Button>
        ) : plan.kind === 'done' ? (
          <Button asChild size="lg" variant="secondary">
            <Link to={`/history/${data.done!.id}`}>{t('today.see')}</Link>
          </Button>
        ) : (
          <Button size="lg" loading={busy} onClick={() => void start()}>
            {!busy && <Play className="h-4 w-4 fill-current" aria-hidden />}
            {t('dashboard.start')}
          </Button>
        )}
      </div>
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {t('workout.alreadyOpen')}
        </p>
      )}
    </div>
  );
}
