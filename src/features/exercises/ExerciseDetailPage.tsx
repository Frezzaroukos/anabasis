import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, ArchiveRestore, Download, Pencil } from 'lucide-react';
import {
  exportExerciseCsv,
  getExercise,
  getExerciseProgress,
  getLastPerformance,
  getPRsByExercise,
  listExerciseCategories,
  setExerciseArchived,
} from '@/lib/db/queries';
import type { PersonalRecord } from '@/lib/db/types';
import { useAppSettings } from '@/hooks/useAppSettings';
import { formatDay } from '@/lib/format';
import { toDisplayWeight } from '@/lib/units';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { BodyVsStrengthChart } from '@/components/charts/BodyVsStrengthChart';
import {
  ExerciseProgressChart,
  CHART_RANGE_DAYS,
  type ChartMetric,
} from '@/components/charts/ExerciseProgressChart';
import type { ChartRangeKey } from '@/components/charts/timeRange';
import { ExerciseFormSheet } from './components/ExerciseFormSheet';
import { CategoryBadge } from '@/components/CategoryBadge';
import { LoadingState, MissingState } from '@/components/ui/loading-state';

const DETAIL_METRICS: ChartMetric[] = ['reps', 'topWeight', 'e1rm', 'volume', 'hold'];

/**
 * Η πρόοδος μιας άσκησης — headline «alive» surface (owner feedback: charts
 * πρέπει να είναι top-level, όχι flat line). Reps/βάρος/e1RM/όγκος σε ΕΝΑ
 * chart με εναλλαγή metric, gold reference line στο πραγματικό PR, και ένα
 * ζωντανό ticker για το «καλύτερο» της περιόδου (useCountUp).
 */
export function ExerciseDetailPage() {
  const { t } = useTranslation();
  const { exerciseId = '' } = useParams();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const [metric, setMetric] = useState<ChartMetric>('topWeight');
  // Προεπιλογή 1Y — ίδιο παράθυρο με πριν (365 σταθερά), τώρα με πραγματικό
  // selector αντί να είναι κλειδωμένο.
  const [range, setRange] = useState<ChartRangeKey>('1Y');
  const [formOpen, setFormOpen] = useState(false);

  const exercise = useLiveQuery(async () => (await getExercise(exerciseId)) ?? null, [exerciseId]);
  const rangeDays = CHART_RANGE_DAYS[range];
  const rawPoints = useLiveQuery(
    () => getExerciseProgress(exerciseId, rangeDays),
    [exerciseId, rangeDays],
  );
  const prs = useLiveQuery(
    () => getPRsByExercise(),
    [],
    new Map<string, PersonalRecord[]>(),
  );
  const last = useLiveQuery(() => getLastPerformance(exerciseId), [exerciseId]);
  const categories = useLiveQuery(() => listExerciseCategories(), [], []);
  const exercisePRs = prs.get(exerciseId) ?? [];

  const onExport = async () => {
    const csv = await exportExerciseCsv(exerciseId);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exercise?.name ?? 'exercise'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (exercise === null) return <MissingState label={t('exercises.notFound')} />;
  if (!exercise || !rawPoints || last === undefined) {
    return <LoadingState label={t('common.loading')} />;
  }

  return (
    <div className="animate-rise-in space-y-6">
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h1 className="min-w-0 break-words font-display text-2xl font-semibold tracking-tight">
            {exercise.name}
          </h1>
          <ActionMenu
            name={exercise.name}
            className="-mr-2 -mt-1.5"
            actions={[
              {
                label: t('exercises.editTitle'),
                Icon: Pencil,
                onSelect: () => setFormOpen(true),
              },
              {
                label: t('exercises.exportCsv'),
                Icon: Download,
                onSelect: () => void onExport(),
              },
              {
                label: t(exercise.is_archived ? 'exercises.unarchive' : 'exercises.archive'),
                Icon: exercise.is_archived ? ArchiveRestore : Archive,
                onSelect: () => void setExerciseArchived(exercise.id, !exercise.is_archived),
              },
            ]}
          />
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <CategoryBadge category={exercise.category} />
          <span>
            {t(`exercises.movementType.${exercise.movement_type}`)}
            {exercise.equipment.length > 0 && ` · ${exercise.equipment.join(', ')}`}
          </span>
        </p>
        {last && (
          <p className="text-xs text-muted-foreground">
            {t('exercises.detail.lastPerformed')}: {formatDay(last.achieved_at)}
            {last.weight_kg != null && ` · ${toDisplayWeight(last.weight_kg, unit)} ${unit}`}
            {last.reps != null && ` × ${last.reps}`}
            {last.hold_seconds != null && ` · ${last.hold_seconds}s`}
          </p>
        )}
      </header>

      <ExerciseProgressChart
        rawPoints={rawPoints}
        prs={exercisePRs}
        unit={unit}
        metrics={DETAIL_METRICS}
        metric={metric}
        onMetricChange={setMetric}
        range={range}
        onRangeChange={setRange}
        isBodyweight={exercise.is_bodyweight}
      />

      {exercise.is_bodyweight && (
        <BodyVsStrengthChart points={rawPoints} unit={unit} range={range} />
      )}

      <ExerciseFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        exercise={exercise}
        categorySuggestions={categories}
      />
    </div>
  );
}
