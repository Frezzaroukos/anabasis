import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ClipboardPaste, Copy, ImagePlus, Pencil, Plus, Repeat } from 'lucide-react';
import {
  getLatestBodyweight,
  getWorkoutDetail,
  localDay,
  moveSetToExercise,
  removeExerciseFromWorkout,
  reorderWorkoutExercises,
  startWorkoutFromCompleted,
} from '@/lib/db/queries';
import { restoreExerciseInWorkout } from '@/lib/db/workoutRestore';
import { formatHMS } from '@/hooks/useSessionTimer';
import { useAppSettings } from '@/hooks/useAppSettings';
import { ClimbMoment } from '@/features/ascent/ClimbMoment';
import { StepSuggestions } from '@/features/skills/components/StepSuggestions';
import { PictureSheet } from '@/features/ascent/picture/PictureSheet';
import { dayShot } from '@/features/ascent/picture/pictures';
import { useAscent } from '@/features/ascent/useAscent';
import { toMeters } from '@/lib/ascent';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import { formatWeight } from '@/lib/units';
import { moveItem } from '@/lib/utils';
import { AddExerciseSheet } from '@/features/workout/components/AddExerciseSheet';
import { QuickPasteWorkoutSheet } from '@/features/workout/components/QuickPasteWorkoutSheet';
import { formatPaceMinPerKm, isSetLoggedActivity } from '@/features/workout/utils';
import type { Exercise } from '@/lib/db/types';
import { Card, SectionTitle } from '@/components/ui/Section';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { LoadingState, MissingState } from '@/components/ui/loading-state';
import { MoveButtons, ReorderBar } from '@/components/ui/reorder';
import { useToast } from '@/components/ui/toast-context';
import { BatchWeightSheet } from './components/BatchWeightSheet';
import { DuplicateWorkoutSheet } from './components/DuplicateWorkoutSheet';
import { EditWorkoutSheet } from './components/EditWorkoutSheet';
import { HistoryExerciseCard, type HistoryEntry } from './components/HistoryExerciseCard';
import { WorkoutRecords } from './components/WorkoutRecords';
import { shownRecord } from './shownRecord';

/**
 * Μία προπόνηση, όπως τη διαβάζεις — και τη διορθώνεις — εκ των υστέρων.
 *
 * Πλήρης διαχείριση επί τόπου: επεξεργασία/επανάληψη/διαγραφή κάθε σετ,
 * προσθήκη σετ ή quick-log, προσθήκη άσκησης που ξεχάστηκε, ή επικόλληση
 * σημειώσεων, χωρίς να χρειάζεται να σβήσεις και να ξαναγράψεις την προπόνηση.
 */
export function WorkoutDetailPage() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const { workoutId } = useParams<{ workoutId: string }>();
  const justFinished = (useLocation().state as { finished?: boolean } | null)?.finished === true;
  const ascent = useAscent();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [sheet, setSheet] = useState<'edit' | 'duplicate' | 'addExercise' | 'paste' | 'picture' | null>(
    null,
  );
  const [reordering, setReordering] = useState(false);
  /** Ασκήσεις που μόλις προστέθηκαν και δεν έχουν ακόμα σετ. */
  const [added, setAdded] = useState<Exercise[]>([]);
  // Το id του σετ ή της άσκησης, όσο είναι ανοιχτό το αντίστοιχο παράθυρο.
  const [movingSet, setMovingSet] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [weighing, setWeighing] = useState<string | null>(null);

  const detail = useLiveQuery(
    () => (workoutId ? getWorkoutDetail(workoutId) : Promise.resolve(null)),
    [workoutId],
    undefined,
  );

  const startedAt = detail?.workout.started_at;
  const bodyweightKg = useLiveQuery(
    () => (startedAt ? getLatestBodyweight(localDay(new Date(startedAt))) : Promise.resolve(null)),
    [startedAt],
    null,
  );

  const loggedIds = useMemo(
    () => new Set(detail?.exercises.map((e) => e.exerciseId) ?? []),
    [detail?.exercises],
  );
  // Με το πρώτο της σετ, μια άσκηση που προστέθηκε έρχεται πια από τη βάση.
  useEffect(() => {
    setAdded((current) => current.filter((e) => !loggedIds.has(e.id)));
  }, [loggedIds]);

  if (detail === undefined) return <LoadingState label={t('common.loading')} />;
  if (detail === null) return <MissingState label={t('history.notFound')} />;

  const { workout, activity, exercises, totalVolume, totalSets, prs } = detail;
  const day = localDay(new Date(workout.started_at));
  const gained = toMeters(ascent?.days.find((d) => d.day === day)?.points ?? 0);
  const title = workout.workout_type ?? activity?.label ?? workout.activity_kind;
  // Ένα τρέξιμο δεν έχει ασκήσεις, εκτός αν γράφτηκαν σετ και άλλαξε μετά το είδος.
  const withSets = isSetLoggedActivity(activity, workout.activity_kind) || totalSets > 0;
  const { distance_km: km, duration_seconds: seconds, feel } = workout;
  // Μία λίστα με το ίδιο key πριν και μετά το πρώτο σετ: η φόρμα μένει ανοιχτή
  // για το δεύτερο.
  const entries: HistoryEntry[] = [
    ...exercises,
    ...added
      .filter((e) => !loggedIds.has(e.id))
      .map((e) => ({ exerciseId: e.id, exercise: e, name: e.name, sets: [], volume: 0 })),
  ];
  const find = (exerciseId: string | null) => exercises.find((e) => e.exerciseId === exerciseId);
  const toRemove = find(removing);
  const toWeigh = find(weighing);
  const close = () => setSheet(null);
  const record = shownRecord(t, prs, exercises, unit);

  const onRepeat = async () => {
    const res = await startWorkoutFromCompleted(workout.id);
    if (!res) {
      showToast({ message: t('workout.alreadyOpen') });
      return;
    }
    // Ο logger διαβάζει `seedExercises` από το location.state και τις
    // προγεμίζει στο νέο active session (ίδιος μηχανισμός με το Calendar).
    navigate('/workout/active', { state: { seedExercises: res.exerciseNames } });
  };

  const onRemoveExercise = async (exerciseId: string) => {
    setRemoving(null);
    await removeExerciseFromWorkout(workout.id, exerciseId);
    showToast({
      message: t('workout.exerciseDeletedToast'),
      actionLabel: t('history.undo'),
      onAction: () => void restoreExerciseInWorkout(workout.id, exerciseId),
      durationMs: 6000,
    });
  };

  return (
    <div className="space-y-6">
      {justFinished && ascent && (
        <ClimbMoment ascent={ascent} day={day} onPicture={() => setSheet('picture')} />
      )}
      {justFinished && <StepSuggestions workoutId={workout.id} />}
      <header>
        <div className="flex items-start justify-between gap-3">
          <h1 className="min-w-0 break-words font-display text-[1.75rem] font-bold leading-tight tracking-tight">
            {title}
          </h1>
          {!justFinished && gained > 0 && (
            <Button
              size="icon"
              variant="secondary"
              className="shrink-0"
              aria-label={t('picture.make')}
              title={t('picture.make')}
              onClick={() => setSheet('picture')}
            >
              <ImagePlus className="h-5 w-5" aria-hidden />
            </Button>
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatDay(workout.started_at, 'long')}
          {feel && ` · ${t(`workout.feelScale.${feel}`)}`}
        </p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Tile
            Icon={Repeat}
            label={t('history.repeat')}
            name={t('history.repeatWorkout')}
            onClick={() => void onRepeat()}
          />
          <Tile
            Icon={Copy}
            label={t('history.duplicateAction')}
            name={t('history.duplicateWorkout')}
            onClick={() => setSheet('duplicate')}
          />
          <Tile
            Icon={Pencil}
            label={t('common.edit')}
            name={t('history.editWorkout')}
            onClick={() => setSheet('edit')}
          />
        </div>
      </header>

      <dl className="grid auto-cols-fr grid-flow-col gap-2 text-center">
        {gained > 0 && <Stat label={t('ascent.climbed')} value={`+${formatNumber(gained)} m`} />}
        {withSets && (
          <>
            <Stat label={t('history.totalSets')} value={String(totalSets)} />
            <Stat
              label={t('history.volume')}
              value={
                totalVolume > 0 ? formatWeight(totalVolume, unit, { granularity: 'computed' }) : '—'
              }
            />
          </>
        )}
        {km != null && (
          <>
            <Stat label={t('progress.distance')} value={`${formatNumber(km)} km`} />
            {!withSets && (
              <Stat label={t('workout.pace')} value={formatPaceMinPerKm(seconds ?? 0, km) ?? '—'} />
            )}
          </>
        )}
        <Stat label={t('workout.duration')} value={seconds ? formatHMS(seconds) : '—'} />
      </dl>

      <WorkoutRecords records={prs} exercises={exercises} fallbackName={title} unit={unit} />

      {reordering && <ReorderBar onDone={() => setReordering(false)} />}
      {!withSets ? null : entries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('workout.noExercises')}
        </p>
      ) : reordering ? (
        <ul className="divide-y divide-border/60 rounded-xl bg-card">
          {exercises.map(({ exerciseId, name }, index) => (
            <li key={exerciseId} className="flex items-center gap-2 py-1 pl-4 pr-1">
              <span className="min-w-0 flex-1 break-words text-sm font-medium">{name}</span>
              <MoveButtons
                name={name}
                index={index}
                count={exercises.length}
                onMove={(delta) =>
                  void reorderWorkoutExercises(
                    workout.id,
                    moveItem(exercises, index, delta).map((e) => e.exerciseId),
                  )
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => (
            <HistoryExerciseCard
              key={entry.exerciseId}
              workoutId={workout.id}
              entry={entry}
              unit={unit}
              bodyweightKg={bodyweightKg}
              onMoveSet={setMovingSet}
              onReorder={exercises.length > 1 ? () => setReordering(true) : undefined}
              onChangeWeight={() => setWeighing(entry.exerciseId)}
              onRemove={() =>
                entry.sets.length > 0
                  ? setRemoving(entry.exerciseId)
                  : setAdded((current) => current.filter((e) => e.id !== entry.exerciseId))
              }
            />
          ))}
        </div>
      )}

      {withSets && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="outline" onClick={() => setSheet('addExercise')}>
            <Plus className="h-4 w-4" aria-hidden />
            {t('history.addExercise')}
          </Button>
          <Button variant="outline" onClick={() => setSheet('paste')}>
            <ClipboardPaste className="h-4 w-4" aria-hidden />
            {t('workout.pasteNotes')}
          </Button>
        </div>
      )}

      {workout.notes && (
        <Card>
          <SectionTitle>{t('workout.notes')}</SectionTitle>
          <p className="whitespace-pre-wrap break-words text-sm">{workout.notes}</p>
        </Card>
      )}

      {ascent && (
        <PictureSheet
          open={sheet === 'picture'}
          onClose={close}
          takenAt={new Date(workout.ended_at ?? workout.started_at)}
          shots={{
            climb: dayShot(t, ascent, day),
            record: record && dayShot(t, ascent, day, record),
          }}
        />
      )}
      <EditWorkoutSheet open={sheet === 'edit'} onClose={close} workout={workout} />
      <DuplicateWorkoutSheet
        open={sheet === 'duplicate'}
        onClose={close}
        workoutId={workout.id}
        onCopied={() => showToast({ message: t('history.duplicateDone') })}
      />
      <AddExerciseSheet
        open={sheet === 'addExercise'}
        onClose={close}
        excludeIds={entries.map((e) => e.exerciseId)}
        onPick={(exercise) => setAdded((current) => [...current, exercise])}
      />
      <QuickPasteWorkoutSheet open={sheet === 'paste'} onClose={close} workoutId={workout.id} />
      <AddExerciseSheet
        open={movingSet != null}
        onClose={() => setMovingSet(null)}
        title={t('workout.moveSetTitle')}
        onPick={(exercise) => {
          if (movingSet) void moveSetToExercise(movingSet, exercise.id);
        }}
      />
      <ConfirmDialog
        open={toRemove != null}
        title={t('workout.removeExerciseConfirmTitle')}
        description={[toRemove?.name, t('workout.removeExerciseConfirmDesc')]
          .filter(Boolean)
          .join(' · ')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => toRemove && void onRemoveExercise(toRemove.exerciseId)}
        onCancel={() => setRemoving(null)}
      />
      {toWeigh && (
        <BatchWeightSheet
          open
          onClose={() => setWeighing(null)}
          workoutId={workout.id}
          exerciseId={toWeigh.exerciseId}
          exerciseName={toWeigh.name}
          sets={toWeigh.sets}
          unit={unit}
          onApplied={(count) =>
            showToast({
              message:
                count > 0 ? t('history.batchWeightDone', { count }) : t('history.batchWeightNone'),
            })
          }
        />
      )}
    </div>
  );
}

function Tile({
  Icon,
  label,
  name,
  onClick,
}: {
  Icon: ComponentType<{ className?: string }>;
  /** Η λέξη κάτω από το εικονίδιο. */
  label: string;
  /** Ολόκληρη η ενέργεια, για αναγνώστες οθόνης και tooltip. */
  name: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name}
      title={name}
      className="flex min-h-15 flex-col items-center justify-center gap-1 rounded-lg bg-card px-1 py-2 text-xs font-semibold transition-colors hover:bg-accent active:scale-[0.98] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className="h-4 w-4 text-muted-foreground" />
      {label}
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse justify-end px-0.5">
      <dt className="mt-1 text-xs text-muted-foreground">{label}</dt>
      <dd className="whitespace-nowrap font-display text-lg font-bold leading-none tabular-nums">
        {value}
      </dd>
    </div>
  );
}
