import { useState, type ComponentType, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, ClipboardPaste, Play, Scale } from 'lucide-react';
import { afterOverlayCloses } from '@/hooks/useOverlay';
import { activityInTitle } from '@/lib/activityName';
import { QuickWeightSheet } from '@/features/dashboard/components/QuickWeightSheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BottomSheet } from '@/components/ui/sheet';
import { getNextUp } from '@/lib/db/nextUp';
import {
  listActivities,
  listCompletedWorkouts,
  localDay,
  startAdHocWorkout,
  startWorkoutFromProgram,
  startWorkoutFromProgramDay,
} from '@/lib/db/queries';
import { listStartable } from '@/lib/db/startable';
import { nextTitles } from '@/lib/domain/workoutTitle';
import { formatDay } from '@/lib/format';
import { cn } from '@/lib/utils';
import { QuickPasteWorkoutSheet } from './QuickPasteWorkoutSheet';

/** Έτοιμα ξεκινήματα για όποιον δεν έχει ακόμα πρόγραμμα. */
const STARTERS = [
  { key: 'home', exercises: ['Push-ups', 'Pike Push-ups', 'Plank', 'Hollow Body Hold'] },
  { key: 'bar', exercises: ['Pull-ups', 'Dips', 'Hanging Leg Raise', 'L-Sit'] },
] as const;

const tile =
  'flex min-h-14 w-full items-center gap-3 rounded-lg bg-card px-4 py-3 text-left transition-colors hover:bg-accent active:scale-[0.99] disabled:opacity-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Κάθε καταγραφή ξεκινά από εδώ: το «+» για σήμερα, το ημερολόγιο για όποια μέρα
 * διάλεξες. Πρώτα αυτό που σειρά έχει, μετά όλα τα άλλα.
 */
export function LogSheet({
  open,
  onClose,
  date = localDay(),
}: {
  open: boolean;
  onClose: () => void;
  date?: string;
}) {
  const [weightOpen, setWeightOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const isToday = date === localDay();

  const then = (next: () => void) => {
    onClose();
    afterOverlayCloses(next);
  };

  return (
    <>
      <BottomSheet
        open={open}
        onClose={onClose}
        title={isToday ? t('log.title') : t('log.titleFor', { date: formatDay(date, 'short') })}
      >
        {open && (
          <LogOptions
            date={date}
            isToday={isToday}
            onStarted={(state) => then(() => navigate('/workout/active', { state }))}
            onPaste={() => then(() => setPasteOpen(true))}
            onWeight={() => then(() => setWeightOpen(true))}
          />
        )}
      </BottomSheet>
      <QuickWeightSheet open={weightOpen} onClose={() => setWeightOpen(false)} />
      <QuickPasteWorkoutSheet
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        initialDate={date}
        onSaved={(saved) => afterOverlayCloses(() => navigate(`/history/${saved.workoutId}`))}
      />
    </>
  );
}

function LogOptions({
  date,
  isToday,
  onStarted,
  onPaste,
  onWeight,
}: {
  date: string;
  isToday: boolean;
  onStarted: (state?: { seedExercises: readonly string[] }) => void;
  onPaste: () => void;
  onWeight: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onDate = isToday ? undefined : date;

  const data = useLiveQuery(async () => {
    const [next, programs, activities, workouts] = await Promise.all([
      getNextUp(),
      listStartable(),
      listActivities(true),
      listCompletedWorkouts(),
    ]);
    // Όσα ξεκινούν από πρόγραμμα έχουν δική τους αρίθμηση από κάτω.
    const own = workouts.filter((w) => w.program_day_id == null && w.program_id == null);
    return { next, programs, activities, titles: nextTitles(own.map((w) => w.workout_type ?? ''), 4) };
  }, []);

  /** Οι συναρτήσεις έναρξης επιστρέφουν `null` όταν υπάρχει ήδη ανοιχτή προπόνηση. */
  const start = async (
    begin: () => Promise<unknown>,
    state?: { seedExercises: readonly string[] },
  ) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (await begin()) onStarted(state);
      else setError(t('workout.alreadyOpen'));
    } finally {
      setBusy(false);
    }
  };

  const startNamed = (name: string) => {
    const label = name.trim();
    const kind = activityInTitle(label, data?.activities ?? [])?.key ?? 'strength';
    void start(() => startAdHocWorkout(kind, onDate, label || null));
  };
  const startProgram = (programId: string, dayId: string | null) =>
    void start(() =>
      dayId ? startWorkoutFromProgramDay(dayId, onDate) : startWorkoutFromProgram(programId, onDate),
    );

  const next = isToday ? data?.next : null;
  return (
    <div className="space-y-5 px-4 pb-5">
      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => startProgram(next.programId, next.dayId)}
          className="flex w-full items-center gap-4 rounded-xl bg-primary px-5 py-4 text-left text-primary-foreground transition active:scale-[0.99] disabled:opacity-60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-elevated"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm opacity-85">{t('log.next')}</span>
            <span className="line-clamp-2 font-display text-xl font-bold leading-tight">{next.name}</span>
          </span>
          <Play className="h-6 w-6 shrink-0 fill-current" aria-hidden />
        </button>
      )}

      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          startNamed(title);
        }}
      >
        <label htmlFor="log-title" className="text-[15px] font-semibold">
          {t('log.free')}
        </label>
        <div className="mt-2 flex gap-2">
          <Input
            id="log-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('log.freePlaceholder')}
            maxLength={80}
            autoComplete="off"
            className="h-12 flex-1"
          />
          <Button type="submit" size="lg" variant={next ? 'secondary' : 'default'} disabled={busy}>
            {t('dashboard.start')}
          </Button>
        </div>
        {data && data.titles.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2">
            {data.titles.map((name) => (
              <li key={name} className="max-w-full">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => startNamed(name)}
                  className="max-w-full truncate rounded-full bg-card px-4 py-2 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring tap:min-h-11"
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </form>

      <div className={cn('grid gap-2', isToday && 'sm:grid-cols-2')}>
        <Option Icon={ClipboardPaste} label={t('log.paste')} hint={t('log.pasteHint')} onClick={onPaste} />
        {isToday && (
          <Option Icon={Scale} label={t('log.weight')} hint={t('log.weightHint')} onClick={onWeight} />
        )}
      </div>

      {data && data.programs.length > 0 && (
        <section>
          <h3 className="text-[15px] font-semibold">{t('log.fromProgram')}</h3>
          <div className="mt-2 space-y-4">
            {data.programs.map((program) => (
              <div key={program.id} className="space-y-2">
                {program.days.length > 0 ? (
                  <>
                    <p className="truncate text-sm text-muted-foreground">{program.name}</p>
                    {program.days.map((day) => (
                      <ProgramOption
                        key={day.id}
                        name={`${day.name} #${day.number}`}
                        exercises={day.exercises}
                        disabled={busy}
                        onClick={() => startProgram(program.id, day.id)}
                      />
                    ))}
                  </>
                ) : (
                  <ProgramOption
                    name={program.name}
                    exercises={program.exercises}
                    disabled={busy}
                    onClick={() => startProgram(program.id, null)}
                  />
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {data?.programs.length === 0 && (
        <section>
          <h3 className="text-[15px] font-semibold">{t('log.starters')}</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {STARTERS.map(({ key, exercises }) => (
              <button
                key={key}
                type="button"
                disabled={busy}
                onClick={() =>
                  void start(
                    () => startAdHocWorkout('strength', onDate, t(`log.starter.${key}`)),
                    { seedExercises: exercises },
                  )
                }
                className={tile}
              >
                <span className="min-w-0">
                  <span className="block font-medium">{t(`log.starter.${key}`)}</span>
                  <span className="block text-sm text-muted-foreground">
                    {t(`log.starter.${key}Hint`)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Option({
  Icon,
  label,
  hint,
  onClick,
}: {
  Icon: ComponentType<{ className?: string }>;
  label: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className={tile}>
      <Icon className="h-5 w-5 shrink-0 text-primary" />
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
}

function ProgramOption({
  name,
  exercises,
  disabled,
  onClick,
}: {
  name: string;
  exercises: number;
  disabled: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={tile}>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="block text-sm text-muted-foreground">
          {t('calendar.dayExercises', { count: exercises })}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
