import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight, Play, Plus } from 'lucide-react';
import {
  getCalendar,
  listActivities,
  localDay,
} from '@/lib/db/queries';
import type { DayActivities } from '@/lib/db/queries';
import { formatHMS } from '@/hooks/useSessionTimer';
import { useAppSettings } from '@/hooks/useAppSettings';
import { afterOverlayCloses } from '@/hooks/useOverlay';
import { formatWeight } from '@/lib/units';
import { cn } from '@/lib/utils';
import { listStartable } from '@/lib/db/startable';
import {
  listScheduledSessions,
  startScheduledSession,
} from '@/lib/db/scheduledSessions';
import type { ScheduledSession } from '@/lib/db/types';
import { LogSheet } from '@/features/workout/components/LogSheet';
import { ScheduledSessionSheet } from './components/ScheduledSessionSheet';
import { Button } from '@/components/ui/button';
import { useAscent } from '@/features/ascent/useAscent';
import { toMeters } from '@/lib/ascent';
import { DayCell } from './components/DayCell';
import { DayWorkoutRow } from './components/DayWorkoutRow';
import { parseDayKey } from './calendarMath';
import { formatNumber } from '@/lib/number';

function monthBounds(year: number, month: number) {
  const first = new Date(year, month, 1);
  const last = new Date(year, month + 1, 0);
  return { first, last };
}

export function CalendarPage() {
  const { t, i18n } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const today = localDay();
  const [monthDirection, setMonthDirection] = useState<'next' | 'prev'>('next');
  const monthStripRef = useRef<HTMLDivElement>(null);
  const monthButtonsRef = useRef<Record<number, HTMLButtonElement | null>>({});
  // Roving focus για το πλέγμα ημερών (πλήκτρα βέλους): κρατά ref ανά ημέρα
  // ώστε το βέλος να μετακινεί πραγματικό DOM focus, όχι μόνο επιλογή.
  const dayButtonsRef = useRef<Record<string, HTMLButtonElement | null>>({});
  // ?day=2026-12-23, από την εβδομάδα της αρχικής.
  const [params] = useSearchParams();
  const [asked] = useState(() => {
    const day = params.get('day');
    return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : today;
  });
  const [cursor, setCursor] = useState(() => {
    const d = parseDayKey(asked);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [selected, setSelected] = useState<string | null>(asked);
  const [addOpen, setAddOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<ScheduledSession | null>(null);
  // Τα start-helpers γυρνούν null όταν υπάρχει ήδη ενεργή προπόνηση (ένας
  // guard στο queries.ts). Πριν, το πάτημα απλά δεν έκανε ΤΙΠΟΤΑ.
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const navigate = useNavigate();

  const activities = useLiveQuery(() => listActivities(true), [], []);

  const programs = useLiveQuery(() => listStartable(), [], []);

  /**
   * «Ξεκίνα» από planned row: ίδιος δρόμος με το κανονικό start (πρόγραμμα-μέρα
   * / flat πρόγραμμα / ad-hoc) και σύνδεση του workout με το planned row. Το
   * status γίνεται `done` μόνο όταν ολοκληρωθεί η προπόνηση (endWorkout).
   */
  const onStartScheduled = async (session: ScheduledSession): Promise<boolean> => {
    if (starting) return false;
    setStarting(true);
    setStartError(null);
    try {
      const result = await startScheduledSession(session);
      if (!result) {
        setStartError(t('workout.alreadyOpen'));
        return false;
      }
      setScheduleOpen(false);
      setEditingSession(null);
      afterOverlayCloses(() => navigate('/workout/active'));
      return true;
    } finally {
      setStarting(false);
    }
  };

  const openScheduleSheet = (session: ScheduledSession | null) => {
    setEditingSession(session);
    setScheduleOpen(true);
  };
  const closeScheduleSheet = () => {
    setScheduleOpen(false);
    setEditingSession(null);
    setStartError(null);
  };

  const labelOf = (kind: string) =>
    activities.find((a) => a.key === kind)?.label ?? kind;

  const { first, last } = monthBounds(cursor.year, cursor.month);
  const fromKey = localDay(first);
  const toKey = localDay(last);

  const cal = useLiveQuery(
    () => getCalendar(fromKey, toKey),
    [fromKey, toKey],
    new Map<string, DayActivities>(),
  );

  // Planned sessions του ορατού μήνα — ΔΕΝ είναι workouts· ζουν σε ξεχωριστό
  // πίνακα και δείχνονται με δικό τους (κούφιο) marker.
  const scheduled = useLiveQuery(
    () => listScheduledSessions(fromKey, toKey),
    [fromKey, toKey],
    [],
  );
  const scheduledByDate = useMemo(() => {
    const map = new Map<string, ScheduledSession[]>();
    for (const session of scheduled) {
      const list = map.get(session.date) ?? [];
      list.push(session);
      map.set(session.date, list);
    }
    return map;
  }, [scheduled]);
  const plannedDates = useMemo(() => {
    const set = new Set<string>();
    for (const session of scheduled) {
      if (session.status === 'planned') set.add(session.date);
    }
    return set;
  }, [scheduled]);

  // Πλέγμα: ξεκινά Δευτέρα (ευρωπαϊκή εβδομάδα)
  const cells = useMemo(() => {
    const lead = (first.getDay() + 6) % 7;
    const out: Array<{ key: string; day: number } | null> = [];
    for (let i = 0; i < lead; i++) out.push(null);
    for (let d = 1; d <= last.getDate(); d++) {
      const date = new Date(cursor.year, cursor.month, d);
      out.push({ key: localDay(date), day: d });
    }
    return out;
  }, [cursor.year, cursor.month, first, last]);

  const monthLabel = first.toLocaleDateString(i18n.resolvedLanguage, {
    month: 'long',
    year: 'numeric',
  });
  const weekdays = useMemo(() => {
    // Δευτέρα-πρώτα ονόματα ημερών από τη locale
    const base = new Date(2024, 0, 1); // Δευτέρα
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return d.toLocaleDateString(i18n.resolvedLanguage, { weekday: 'short' });
    });
  }, [i18n.resolvedLanguage]);

  const shift = (delta: number) => {
    setMonthDirection(delta > 0 ? 'next' : 'prev');
    setCursor(({ year, month }) => {
      const m = month + delta;
      return { year: year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 };
    });
  };

  const goToday = () => {
    const d = new Date();
    const from = cursor.year * 12 + cursor.month;
    const to = d.getFullYear() * 12 + d.getMonth();
    setMonthDirection(to >= from ? 'next' : 'prev');
    setCursor({ year: d.getFullYear(), month: d.getMonth() });
    setSelected(today);
  };

  const goToMonth = (month: number) => {
    setMonthDirection(month >= cursor.month ? 'next' : 'prev');
    setCursor({ year: cursor.year, month });
  };

  /**
   * Πλοήγηση πλέγματος με βέλη (APG grid pattern): ←/→ μέρα, ↑/↓ εβδομάδα,
   * Home/End αρχή/τέλος εβδομάδας. Μετακινεί το focus στο κελί της νέας
   * ημέρας· αν βγει εκτός μήνα, αλλάζει μήνα και εστιάζει την αντίστοιχη μέρα
   * μόλις το πλέγμα ξανα-render-άρει.
   */
  const onDayKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, key: string) => {
    const delta =
      e.key === 'ArrowLeft'
        ? -1
        : e.key === 'ArrowRight'
          ? 1
          : e.key === 'ArrowUp'
            ? -7
            : e.key === 'ArrowDown'
              ? 7
              : 0;
    let targetKey: string | null = null;
    if (delta !== 0) {
      const base = parseDayKey(key);
      base.setDate(base.getDate() + delta);
      targetKey = localDay(base);
    } else if (e.key === 'Home' || e.key === 'End') {
      const base = parseDayKey(key);
      // Δευτέρα = 0 στη δική μας εβδομάδα (getDay: Κυρ=0 → +6 %7)
      const weekday = (base.getDay() + 6) % 7;
      base.setDate(base.getDate() + (e.key === 'Home' ? -weekday : 6 - weekday));
      targetKey = localDay(base);
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      shift(e.key === 'PageUp' ? -1 : 1);
      return;
    } else {
      return;
    }
    e.preventDefault();
    const target = parseDayKey(targetKey);
    setSelected(targetKey);
    if (target.getMonth() !== cursor.month || target.getFullYear() !== cursor.year) {
      setMonthDirection(target > new Date(cursor.year, cursor.month, 1) ? 'next' : 'prev');
      setCursor({ year: target.getFullYear(), month: target.getMonth() });
    }
    // Το κελί μπορεί να μην υπάρχει ακόμα (αλλαγή μήνα) — εστίασε στο επόμενο frame.
    requestAnimationFrame(() => dayButtonsRef.current[targetKey!]?.focus());
  };

  useEffect(() => {
    const strip = monthStripRef.current;
    const active = monthButtonsRef.current[cursor.month];
    if (!strip || !active) return;
    const left = active.offsetLeft - strip.clientWidth / 2 + active.clientWidth / 2;
    if (typeof strip.scrollTo === 'function') {
      strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  }, [cursor.month, cursor.year]);

  const day = selected ? cal.get(selected) : undefined;
  // Ό,τι έγινε προπόνηση φαίνεται ως προπόνηση, όχι και δεύτερη φορά ως σχέδιο.
  const dayScheduled = (scheduledByDate.get(selected ?? '') ?? []).filter(
    (s) => !day?.workouts.some((w) => w.id === s.workout_id),
  );

  // Σύνοψη ορατού μήνα — δίνει νόημα σε άδεια/γεμάτη σελίδα χωρίς να ανοίξεις μέρα.
  const monthStats = useMemo(() => {
    let workouts = 0;
    const kinds = new Set<string>();
    const days = new Set<string>();
    for (const [key, d] of cal) {
      if (!key.startsWith(`${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}`)) continue;
      for (const w of d.workouts) {
        workouts += 1;
        kinds.add(w.kind);
        days.add(key);
      }
    }
    return { workouts, kinds: kinds.size, days: days.size };
  }, [cal, cursor.year, cursor.month]);

  // Το σερί έχει νόημα μόνο στον τρέχοντα πραγματικό μήνα — σε παλιό/μελλοντικό
  // μήνα θα μπέρδευε («σερί» δίπλα σε Μάρτιο ενώ είσαι σε Αύγουστο).
  const isCurrentMonthView = useMemo(() => {
    const now = new Date();
    return now.getFullYear() === cursor.year && now.getMonth() === cursor.month;
  }, [cursor.year, cursor.month]);
  const ascent = useAscent();
  const climbed = useMemo(() => new Map(ascent?.days.map((d) => [d.day, d.points])), [ascent]);
  const monthMeters = toMeters(
    cells.reduce((sum, c) => sum + (c ? (climbed.get(c.key) ?? 0) : 0), 0),
  );

  return (
    <div className="space-y-6">
      <header>
        <div className="flex items-center justify-between gap-2">
          <h1 className="min-w-0 truncate font-display text-[1.6rem] font-bold capitalize leading-tight tracking-tight">
            {monthLabel}
          </h1>
          <div className="flex shrink-0 items-center gap-1">
            {!isCurrentMonthView && (
              <Button size="sm" variant="secondary" onClick={goToday}>
                {t('calendar.today')}
              </Button>
            )}
            <Button size="icon" variant="ghost" onClick={() => shift(-1)} aria-label={t('calendar.prev')}>
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </Button>
            <Button size="icon" variant="ghost" onClick={() => shift(1)} aria-label={t('calendar.next')}>
              <ChevronRight className="h-5 w-5" aria-hidden />
            </Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {monthStats.workouts > 0
            ? [
                t('calendar.monthWorkouts', { count: monthStats.workouts }),
                monthMeters > 0 && `+${formatNumber(monthMeters)} m`,
              ]
                .filter(Boolean)
                .join(' · ')
            : t('calendar.monthEmpty')}
        </p>
        <div
          ref={monthStripRef}
          role="group"
          className="-mx-5 mt-3 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden"
          aria-label={t('calendar.title')}
        >
          {Array.from({ length: 12 }, (_, month) => {
            const date = new Date(cursor.year, month, 1);
            return (
              <button
                key={month}
                ref={(el) => {
                  monthButtonsRef.current[month] = el;
                }}
                type="button"
                onClick={() => goToMonth(month)}
                aria-pressed={cursor.month === month}
                aria-label={date.toLocaleDateString(i18n.resolvedLanguage, {
                  month: 'long',
                  year: 'numeric',
                })}
                className={cn(
                  'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors tap:min-h-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  cursor.month === month
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:bg-foreground/7 hover:text-foreground',
                )}
              >
                {date.toLocaleDateString(i18n.resolvedLanguage, { month: 'short' })}
              </button>
            );
          })}
        </div>
      </header>

      <div
        key={`${cursor.year}-${cursor.month}`}
        className={cn(
          'rounded-2xl bg-card p-3 shadow-elevated max-sm:px-2',
          monthDirection === 'next' ? 'animate-slide-in-forward' : 'animate-slide-in-back',
        )}
      >
        <div className="mb-1 grid grid-cols-7 gap-1">
          {weekdays.map((w) => (
            <div key={w} className="py-1.5 text-center text-xs text-muted-foreground">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((c, i) =>
            c === null ? (
              <span key={`pad-${i}`} />
            ) : (
              <DayCell
                key={c.key}
                ref={(el) => {
                  dayButtonsRef.current[c.key] = el;
                }}
                day={c.day}
                label={parseDayKey(c.key).toLocaleDateString(i18n.resolvedLanguage, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
                trained={(cal.get(c.key)?.workouts.length ?? 0) > 0}
                meters={toMeters(climbed.get(c.key) ?? 0)}
                planned={plannedDates.has(c.key)}
                isToday={c.key === today}
                isSelected={c.key === selected}
                onSelect={() => setSelected(c.key)}
                onKeyDown={(e) => onDayKeyDown(e, c.key)}
              />
            ),
          )}
        </div>
      </div>

      {selected && (
        <section
          key={selected}
          className="animate-page-enter rounded-2xl bg-card p-4.5 shadow-elevated"
        >
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="min-w-0 font-display text-lg font-bold capitalize leading-tight">
              {parseDayKey(selected).toLocaleDateString(i18n.resolvedLanguage, {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              })}
            </h2>
            {day?.weight != null && (
              <p className="shrink-0 text-sm tabular-nums text-muted-foreground">
                {formatWeight(day.weight, unit, { granularity: 'body' })}
              </p>
            )}
          </div>

          {startError && (
            <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {startError}
            </p>
          )}

          {day && day.workouts.length > 0 && (
            <ul className="mt-2 divide-y divide-border/70">
              {day.workouts.map((w) => (
                <DayWorkoutRow
                  key={w.id}
                  id={w.id}
                  title={w.label ?? labelOf(w.kind)}
                  meta={[
                    w.sets ? t('workout.summary.sets', { count: w.sets }) : null,
                    w.distanceKm ? `${formatNumber(w.distanceKm)} km` : null,
                    w.durationSeconds ? formatHMS(w.durationSeconds) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              ))}
            </ul>
          )}

          {dayScheduled.length > 0 && (
            <ul className="mt-2 divide-y divide-border/70">
              {dayScheduled.map((s) => (
                <li key={s.id} className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openScheduleSheet(s)}
                    className="min-w-0 flex-1 rounded-md py-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        'block truncate font-medium',
                        s.status === 'skipped' && 'text-muted-foreground line-through',
                      )}
                    >
                      {s.title}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {[s.time, t(`calendar.status.${s.status}`)].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  {s.status === 'planned' && s.date <= today && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={starting}
                      onClick={() => void onStartScheduled(s)}
                    >
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden />
                      {t('dashboard.start')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!day?.workouts.length && dayScheduled.length === 0 && (
            <p className="mt-1 text-[15px] text-muted-foreground">
              {t(selected > today ? 'calendar.emptyFuture' : 'calendar.emptyDay')}
            </p>
          )}

          <div className="mt-4 grid auto-cols-fr gap-2.5 min-[22.5rem]:grid-flow-col">
            {selected <= today && (
              <Button className="px-3" onClick={() => setAddOpen(true)}>
                <Plus className="h-4.5 w-4.5" aria-hidden />
                {t('calendar.logDay')}
              </Button>
            )}
            <Button
              className="px-3"
              variant={selected > today ? 'default' : 'secondary'}
              onClick={() => openScheduleSheet(null)}
            >
              {t('calendar.scheduleSession')}
            </Button>
          </div>
        </section>
      )}

      <LogSheet open={addOpen} onClose={() => setAddOpen(false)} date={selected ?? today} />

      {scheduleOpen && (
        <ScheduledSessionSheet
          key={editingSession?.id ?? `new-${selected ?? today}`}
          onClose={closeScheduleSheet}
          date={editingSession?.date ?? selected ?? today}
          session={editingSession}
          programs={programs}
          activities={activities}
          onStart={onStartScheduled}
        />
      )}
    </div>
  );
}
