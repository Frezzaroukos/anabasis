import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { listLoggedCardio } from '@/lib/db/loggedActivities';
import { getActivityPRs, getActivityProgress } from '@/lib/db/queries';
import { cn } from '@/lib/utils';
import { ActivityIcon } from '@/components/activityIcon';
import { ChartSkeleton } from '@/components/charts/ChartSkeleton';
import { TimeRangeSelector } from '@/components/charts/TimeRangeSelector';
import {
  CHART_RANGE_DAYS,
  type ChartRangeKey,
} from '@/components/charts/timeRange';
import { formatNumber } from '@/lib/number';

const ActivityProgressBody = lazy(() => import('./ActivityProgress.body'));

type ActMetric = 'distanceKm' | 'paceSecPerKm';

function fmtPace(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

const RECORDS = [
  {
    type: 'longest_distance',
    labelKey: 'progress.longestDistance',
    format: (km: number) => `${formatNumber(km)} km`,
  },
  {
    type: 'fastest_pace',
    labelKey: 'progress.fastestPace',
    format: (seconds: number) => `${fmtPace(seconds)}/km`,
  },
  {
    type: 'longest_duration',
    labelKey: 'history.pr.longest_duration',
    format: (seconds: number) => `${Math.round(seconds / 60)} min`,
  },
];

/** Πρόοδος για όσα δεν έχουν σετ: τρέξιμο, ποδήλατο, κολύμβηση. */
export function ActivityProgress() {
  const { t } = useTranslation();
  const [activityKey, setActivityKey] = useState<string | null>(null);
  const [metric, setMetric] = useState<ActMetric>('distanceKm');
  const [range, setRange] = useState<ChartRangeKey>('3M');

  const activities = useLiveQuery(() => listLoggedCardio(), [], []);
  const rangeDays = CHART_RANGE_DAYS[range];
  const points = useLiveQuery(
    () => (activityKey ? getActivityProgress(activityKey, rangeDays) : Promise.resolve([])),
    [activityKey, rangeDays],
    [],
  );
  const prs = useLiveQuery(
    () => (activityKey ? getActivityPRs(activityKey) : Promise.resolve(new Map())),
    [activityKey],
    new Map(),
  );

  const selected = activities.find((a) => a.key === activityKey) ?? null;
  const withData = points.filter((p) => p[metric] != null);

  if (activities.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-foreground">
        {t('progress.activities')}
      </h2>

      {!activityKey ? (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl bg-card">
          {activities.map((a) => (
            <li key={a.key}>
              <button
                onClick={() => {
                  setActivityKey(a.key);
                  setMetric(a.tracks_distance ? 'distanceKm' : 'paceSecPerKm');
                }}
                className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-elevated active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <ActivityIcon activity={a} className="h-5 w-5 shrink-0" />
                <span className="flex-1 truncate text-sm font-medium">{a.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-lg font-medium">
              {selected?.label}
            </h3>
            <button
              onClick={() => setActivityKey(null)}
              className="text-xs text-muted-foreground underline-offset-2 hover:underline"
            >
              {t('progress.change')}
            </button>
          </div>

          <dl className="flex flex-wrap gap-x-6 gap-y-2">
            {RECORDS.map(({ type, labelKey, format }) => {
              const record = prs.get(type);
              return record ? (
                <div key={type}>
                  <dt className="text-sm text-muted-foreground">{t(labelKey)}</dt>
                  <dd className="font-display text-xl font-bold text-gold-strong">
                    {format(record.value)}
                  </dd>
                </div>
              ) : null;
            })}
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {selected?.tracks_distance ? (
              <div className="flex gap-1">
                {(['distanceKm', 'paceSecPerKm'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMetric(m)}
                    className={cn(
                      'rounded-md border border-border px-3 py-1 text-xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                      metric === m
                        ? 'border-primary/40 bg-primary text-primary-foreground shadow-glow-sm'
                        : 'hover:bg-elevated',
                    )}
                  >
                    {t(m === 'distanceKm' ? 'progress.distance' : 'progress.pace')}
                  </button>
                ))}
              </div>
            ) : (
              <span />
            )}
            <TimeRangeSelector value={range} onChange={setRange} />
          </div>

          {withData.length < 2 ? (
            <div className="rounded-xl bg-card p-6 text-center text-sm text-muted-foreground">
              {t('progress.needMore')}
            </div>
          ) : (
            <div className="rounded-xl bg-card p-4.5 shadow-elevated">
              <div className="h-48 w-full">
                <Suspense fallback={<ChartSkeleton />}>
                  <ActivityProgressBody
                    withData={withData as unknown as Array<Record<string, unknown>>}
                    metric={metric}
                  />
                </Suspense>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
