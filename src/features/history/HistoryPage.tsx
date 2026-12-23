import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  CalendarPlus,
  Clock,
  Dumbbell,
  Layers,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { formatHMS } from '@/hooks/useSessionTimer';
import {
  listActivities,
  listAllExercises,
  listWorkoutSummaries,
  localDay,
  type WorkoutSummary,
} from '@/lib/db/queries';
import { useAppSettings } from '@/hooks/useAppSettings';
import { formatWeight } from '@/lib/units';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, Input, Select } from '@/components/ui/input';
import { ProgressHistoryTabs } from './components/ProgressHistoryTabs';
import { Link } from 'react-router-dom';
import { Segmented } from '@/components/ui/segmented';
import { nameMatches } from '@/lib/domain/exerciseNames';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';

const VIRTUALIZE_THRESHOLD = 50;

type GroupMode = 'month' | 'week';

type HistoryRow =
  | { type: 'group'; key: string; label: string; count: number; volume: number }
  | { type: 'workout'; summary: WorkoutSummary };

/** Δευτέρα της εβδομάδας μιας τοπικής ημέρας YYYY-MM-DD. */
function weekStartOf(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const offset = (date.getDay() + 6) % 7; // 0 = Δευτέρα
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(
    monday.getDate(),
  ).padStart(2, '0')}`;
}

/** Η μέρα όπως την έζησε ο χρήστης· το `started_at` είναι σε UTC. */
const dayOf = (s: WorkoutSummary) => localDay(new Date(s.workout.started_at));

export function HistoryPage() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';

  const completed = useLiveQuery(() => listWorkoutSummaries(), []);
  const list = useMemo(() => completed ?? [], [completed]);

  // ── Φίλτρα: ελεύθερο κείμενο, άσκηση, εύρος ημερομηνιών ──
  const [query, setQuery] = useState('');
  const [exerciseFilter, setExerciseFilter] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [groupMode, setGroupMode] = useState<GroupMode>('month');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const activeFilters = [exerciseFilter, fromDate, toDate].filter(Boolean).length;

  const clearFilters = () => {
    setQuery('');
    setExerciseFilter('');
    setFromDate('');
    setToDate('');
  };

  const activityLabels = useLiveQuery(
    async () => new Map((await listActivities(true)).map((a) => [a.key, a.label])),
    [],
    new Map<string, string>(),
  );
  // Και οι αρχειοθετημένες: μια παλιά προπόνηση μπορεί να έχει άσκηση που έκτοτε έφυγε.
  const exerciseNames = useLiveQuery(
    async () => new Map((await listAllExercises()).map((e) => [e.id, e.name])),
    [],
    new Map<string, string>(),
  );
  const exerciseOptions = useMemo(
    () =>
      [...new Set(list.flatMap((s) => s.exerciseIds))]
        .map((id) => ({ id, name: exerciseNames.get(id) ?? '—' }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [list, exerciseNames],
  );

  const filtered = useMemo(() => {
    const q = query.trim();
    const found = (s: WorkoutSummary) =>
      [
        s.workout.workout_type ?? activityLabels.get(s.workout.activity_kind) ?? s.workout.activity_kind,
        ...s.exerciseIds.map((id) => exerciseNames.get(id) ?? ''),
      ].some((name) => nameMatches(name, q));
    return list.filter((s) => {
      const day = dayOf(s);
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;
      if (exerciseFilter && !s.exerciseIds.includes(exerciseFilter)) return false;
      return !q || found(s);
    });
  }, [list, query, exerciseFilter, fromDate, toDate, activityLabels, exerciseNames]);

  const groupLabel = useCallback(
    (key: string) =>
      groupMode === 'month'
        ? formatDay(`${key}-01`, 'fullMonth')
        : t('history.weekOf', { date: formatDay(key, 'short') }),
    [groupMode, t],
  );
  // Ομαδοποίηση ανά μήνα ή εβδομάδα, με σύνοψη (πλήθος + όγκος) ανά ομάδα.
  const groups = useMemo(() => {
    const map = new Map<string, WorkoutSummary[]>();
    for (const s of filtered) {
      const day = dayOf(s);
      const key = groupMode === 'month' ? day.slice(0, 7) : weekStartOf(day);
      const arr = map.get(key) ?? [];
      arr.push(s);
      map.set(key, arr);
    }
    return [...map.entries()];
  }, [filtered, groupMode]);
  const historyRows = useMemo<HistoryRow[]>(
    () =>
      groups.flatMap(([key, items]) => [
        {
          type: 'group' as const,
          key,
          label: groupLabel(key),
          count: items.length,
          volume: items.reduce((a, s) => a + s.volume, 0),
        },
        ...items.map((summary) => ({ type: 'workout' as const, summary })),
      ]),
    [groups, groupLabel],
  );
  const virtualized = filtered.length > VIRTUALIZE_THRESHOLD;
  const virtualListRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    if (!virtualized) return;
    const el = virtualListRef.current;
    if (!el) return;
    const update = () => setScrollMargin(el.offsetTop);
    update();
    window.addEventListener('resize', update);
    // Τα φίλτρα ανοίγουν και κλείνουν πάνω από τη λίστα: το offsetTop αλλάζει
    // χωρίς resize ή αλλαγή πλήθους γραμμών, και με παλιό margin ο window
    // virtualizer άφηνε κενά σε 50+ items.
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    return () => {
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, [virtualized, historyRows.length]);
  const rowVirtualizer = useWindowVirtualizer({
    count: virtualized ? historyRows.length : 0,
    estimateSize: (index) => historyRows[index]?.type === 'group' ? 52 : 104,
    overscan: 6,
    scrollMargin,
  });

  const loading = completed === undefined;

  if (loading) {
    return (
      <div className="space-y-6">
        <header>
          <h1 className="font-display text-2xl font-semibold tracking-tight">{t('history.title')}</h1>
        </header>
        <ProgressHistoryTabs />
        <HistorySkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          {t('history.title')}
        </h1>
        {list.length > 0 && (
          <p className="mt-1 font-mono text-sm tabular-nums text-muted-foreground">
            {t('history.completedCount', { count: list.length })}
          </p>
        )}
      </header>

      <ProgressHistoryTabs />

      {list.length > 0 && (
        <section aria-label={t('history.filtersLabel')}>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('common.search')}
                aria-label={t('history.searchPlaceholder')}
                className="pl-9"
              />
            </div>
            <Button
              variant="outline"
              aria-expanded={filtersOpen}
              aria-controls={filtersId}
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              {t('history.filters')}{' '}
              {activeFilters > 0 && (
                <span className="font-mono tabular-nums text-primary">{activeFilters}</span>
              )}
            </Button>
          </div>
          <div id={filtersId} hidden={!filtersOpen} className="mt-3 rounded-xl bg-card p-4">
            <div className="grid gap-x-2 gap-y-3 min-[360px]:grid-cols-2">
              <Field
                label={t('history.filterByExercise')}
                className="min-[360px]:col-span-2 sm:col-span-1"
              >
                <Select value={exerciseFilter} onChange={(e) => setExerciseFilter(e.target.value)}>
                  <option value="">{t('history.allExercises')}</option>
                  {exerciseOptions.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <FieldGroup
                label={t('history.groupBy')}
                className="min-[360px]:col-span-2 sm:col-span-1"
              >
                <Segmented
                  label={t('history.groupBy')}
                  value={groupMode}
                  options={[
                    { value: 'month', label: t('history.groupMonth') },
                    { value: 'week', label: t('history.groupWeek') },
                  ]}
                  onChange={setGroupMode}
                />
              </FieldGroup>
              <Field label={t('history.filterDateFrom')}>
                <Input
                  type="date"
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(e) => setFromDate(e.target.value)}
                />
              </Field>
              <Field label={t('history.filterDateTo')}>
                <Input
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => setToDate(e.target.value)}
                />
              </Field>
            </div>
          </div>
        </section>
      )}

      {list.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-10 text-center">
          <Dumbbell className="h-8 w-8 text-muted-foreground/60" aria-hidden />
          <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
          <Link
            to="/calendar"
            className="mt-1 flex h-11 items-center gap-2 rounded-md border border-border px-4 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CalendarPlus className="h-4 w-4" aria-hidden />
            {t('history.logFirst')}
          </Link>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-8 text-center text-sm text-muted-foreground">
          <p>{t('history.noResults')}</p>
          <Button variant="outline" onClick={clearFilters}>
            <X className="h-4 w-4" aria-hidden />
            {t('history.clearFilters')}
          </Button>
        </div>
      ) : virtualized ? (
        <div
          ref={virtualListRef}
          className="relative"
          style={{ height: rowVirtualizer.getTotalSize() }}
          role="list"
          aria-label={t('history.title')}
        >
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const row = historyRows[virtualRow.index];
            if (!row) return null;
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={rowVirtualizer.measureElement}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${virtualRow.start - scrollMargin}px)` }}
              >
                {row.type === 'group' ? (
                  <GroupHeader label={row.label} count={row.count} volume={row.volume} unit={unit} t={t} />
                ) : (
                  <div className="pb-2" role="listitem">
                    <WorkoutHistoryCard
                      summary={row.summary}
                      unit={unit}
                      activity={activityLabels.get(row.summary.workout.activity_kind) ?? row.summary.workout.activity_kind}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map(([key, items]) => (
            <section key={key}>
              <GroupHeader
                label={groupLabel(key)}
                count={items.length}
                volume={items.reduce((a, s) => a + s.volume, 0)}
                unit={unit}
                t={t}
              />
              <ul className="stagger space-y-2">
                {items.map((summary) => (
                  <li key={summary.workout.id}>
                    <WorkoutHistoryCard
                      summary={summary}
                      unit={unit}
                      activity={activityLabels.get(summary.workout.activity_kind) ?? summary.workout.activity_kind}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function GroupHeader({
  label,
  count,
  volume,
  unit,
  t,
}: {
  label: string;
  count: number;
  volume: number;
  unit: 'kg' | 'lb';
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 px-1 pt-5 first:pt-0">
      <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </h2>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">
        {t('history.rangeSummary', {
          count,
          volume: volume > 0 ? formatWeight(volume, unit, { granularity: 'computed' }) : '—',
        })}
      </span>
    </div>
  );
}

function WorkoutHistoryCard({
  summary: { workout: w, setCount, volume, topExercise },
  unit,
  activity,
}: {
  summary: WorkoutSummary;
  unit: 'kg' | 'lb';
  activity: string;
}) {
  const hasMeta = setCount > 0 || volume > 0 || w.distance_km != null || w.duration_seconds != null;
  return (
    <Link
      to={`/history/${w.id}`}
      className="block rounded-xl bg-card px-4 py-3 transition-colors hover:bg-elevated active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-sm font-medium">{w.workout_type ?? activity}</p>
        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
          {formatDay(w.started_at, 'short')}
        </span>
      </div>
      {hasMeta && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
          {setCount > 0 && (
            <span className="flex items-center gap-1">
              <Layers className="h-3 w-3" aria-hidden />
              {setCount}
            </span>
          )}
          {volume > 0 && <span>{formatWeight(volume, unit, { granularity: 'computed' })}</span>}
          {w.distance_km != null && <span>{formatNumber(w.distance_km)} km</span>}
          {w.duration_seconds ? (
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden />
              {formatHMS(w.duration_seconds)}
            </span>
          ) : null}
        </div>
      )}
      {topExercise && (
        <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted-foreground">
          <Dumbbell className="h-3 w-3 shrink-0" aria-hidden />
          {topExercise}
        </p>
      )}
    </Link>
  );
}


function HistorySkeleton() {
  const { t } = useTranslation();
  return (
    <div className="space-y-2" role="status" aria-label={t('common.loading')}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-[5.5rem] animate-pulse rounded-xl bg-card" aria-hidden />
      ))}
    </div>
  );
}
