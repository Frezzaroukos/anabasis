import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpDown, Plus, SlidersHorizontal, Trash2, X, Zap } from 'lucide-react';
import { addSet, type WorkoutDetailExercise } from '@/lib/db/queries';
import { addQuickSets } from '@/lib/db/workoutHelpers';
import type { SetType, WeightUnit } from '@/lib/db/types';
import { formatWeight } from '@/lib/units';
import { ActionMenu, type MenuAction } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/Section';
import { AddSetInline, type SetIntensity } from '@/features/workout/components/AddSetInline';
import { LoadToggle } from '@/features/workout/components/LoadToggle';
import { QuickSetsForm } from '@/features/workout/components/QuickSetsForm';
import { SetRow } from '@/features/workout/components/SetRow';
import type { QuickSet } from '@/features/workout/quickLog';

export type HistoryEntry = Pick<
  WorkoutDetailExercise,
  'exerciseId' | 'exercise' | 'name' | 'sets' | 'volume'
>;

interface HistoryExerciseCardProps {
  workoutId: string;
  /** Η άσκηση όπως βρίσκεται στην προπόνηση· χωρίς σετ όταν μόλις προστέθηκε. */
  entry: HistoryEntry;
  unit: WeightUnit;
  bodyweightKg: number | null;
  onMoveSet?: (setId: string) => void;
  onReorder?: () => void;
  onChangeWeight?: () => void;
  onRemove: () => void;
}

/** Μία άσκηση μιας παλιάς προπόνησης, με όλα όσα χρειάζονται για να τη διορθώσεις. */
export function HistoryExerciseCard({
  workoutId,
  entry: { exerciseId, exercise, name, sets, volume },
  unit,
  bodyweightKg,
  onMoveSet,
  onReorder,
  onChangeWeight,
  onRemove,
}: HistoryExerciseCardProps) {
  const { t } = useTranslation();
  const isHold = exercise?.default_unit === 'sec';
  const lastSet = sets.at(-1) ?? null;
  const [weighted, setWeighted] = useState(
    lastSet ? lastSet.weight_kg != null : !exercise?.is_bodyweight,
  );
  const [mode, setMode] = useState<'idle' | 'set' | 'quick'>(sets.length === 0 ? 'set' : 'idle');
  const [setType, setSetType] = useState<SetType>('normal');

  const onAddSet = async (
    weightKg: number | null,
    reps: number | null,
    holdSeconds: number | null,
    intensity: SetIntensity,
    restPauseReps: number[],
  ) => {
    await addSet({
      workout_id: workoutId,
      exercise_id: exerciseId,
      weight_kg: weightKg,
      bodyweight_kg: exercise?.is_bodyweight ? bodyweightKg : null,
      reps,
      rest_pause_reps: restPauseReps,
      hold_seconds: holdSeconds,
      set_type: setType,
      group_id: setType === 'dropset' || setType === 'superset' ? crypto.randomUUID() : null,
      is_warmup: setType === 'warmup',
      is_failure: setType === 'failure',
      rpe: intensity.rpe,
      rir: intensity.rir,
      tempo: intensity.tempo,
      notes: intensity.notes ?? null,
    });
    if (setType === 'dropset') setSetType('normal');
  };

  const onQuickSubmit = async (parsed: QuickSet[]) => {
    if (!exercise) return;
    await addQuickSets({ workoutId, exercise, parsed, weighted, bodyweightKg });
    setMode('idle');
  };

  const actions: MenuAction[] = [
    ...(onReorder ? [{ label: t('common.reorder'), Icon: ArrowUpDown, onSelect: onReorder }] : []),
    ...(onChangeWeight && sets.some((s) => s.weight_kg != null)
      ? [{ label: t('history.batchWeightTitle'), Icon: SlidersHorizontal, onSelect: onChangeWeight }]
      : []),
    { label: t('workout.removeExercise'), Icon: Trash2, onSelect: onRemove, destructive: true },
  ];

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-start gap-1 py-1 pl-1 pr-1">
        <Link
          to={`/exercises/${exerciseId}`}
          className="min-w-0 flex-1 rounded-md px-3 py-2.5 transition-colors hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="block break-words text-sm font-medium leading-snug">{name}</span>
          {sets.length > 0 && (
            <span className="mt-0.5 block font-mono text-xs tabular-nums text-muted-foreground">
              {[
                t('workout.summary.sets', { count: sets.length }),
                volume > 0 && formatWeight(volume, unit, { granularity: 'computed' }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </Link>
        {sets.length > 0 ? (
          <ActionMenu name={name} actions={actions} />
        ) : (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t('workout.removeExercise')}
            title={t('workout.removeExercise')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      {sets.length > 0 && (
        <div className="divide-y divide-border/60 border-t border-border/60">
          {sets.map((s) => (
            <SetRow
              key={s.id}
              set={s}
              weighted={weighted}
              holdMode={isHold}
              animateCommit={false}
              onMoveToExercise={onMoveSet ? () => onMoveSet(s.id) : undefined}
            />
          ))}
        </div>
      )}

      <div className="border-t border-border/50 bg-muted/15 p-2">
        {mode !== 'idle' && !isHold && (
          <div className="mb-2 flex">
            <LoadToggle weighted={weighted} onChange={setWeighted} />
          </div>
        )}
        {mode === 'quick' ? (
          <QuickSetsForm
            weighted={weighted}
            isHold={isHold}
            unit={unit}
            onSubmit={onQuickSubmit}
            onCancel={() => setMode('idle')}
          />
        ) : mode === 'set' ? (
          <AddSetInline
            weighted={weighted}
            holdMode={isHold}
            unit={unit}
            initialWeight={lastSet?.weight_kg ?? null}
            initialReps={lastSet?.reps ?? null}
            initialHoldSeconds={lastSet?.hold_seconds ?? null}
            onSave={onAddSet}
            onCancel={() => setMode('idle')}
            setType={setType}
            onSetTypeChange={setSetType}
          />
        ) : (
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 text-muted-foreground"
              onClick={() => setMode('set')}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t('workout.addSet')}
            </Button>
            {exercise && (
              <Button
                variant="ghost"
                size="sm"
                className="flex-1 text-muted-foreground"
                onClick={() => setMode('quick')}
              >
                <Zap className="h-4 w-4" aria-hidden />
                {t('workout.quickLog')}
              </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
