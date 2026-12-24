import { lazy, Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { ExercisePoint } from '@/lib/db/queries';
import type { PersonalRecord, PRType, WeightUnit } from '@/lib/db/types';
import { formatNumber } from '@/lib/number';
import { toDisplayWeight } from '@/lib/units';
import { cn } from '@/lib/utils';
import { ChartSkeleton } from './ChartSkeleton';
import { TimeRangeSelector } from './TimeRangeSelector';
import { CHART_RANGE_DAYS, type ChartRangeKey } from './timeRange';

const ExerciseProgressChartBody = lazy(() => import('./ExerciseProgressChart.body'));

export type ChartMetric = 'reps' | 'topWeight' | 'e1rm' | 'volume' | 'hold';

interface MetricOption {
  key: ChartMetric;
  labelKey: string;
  prType: PRType;
  /** reps: όχι μετατροπή μονάδας/κατάληξη μονάδας — καθαρός αριθμός. */
  unitless?: boolean;
  /** κατάληξη για unitless metrics (π.χ. 's' στα holds) */
  suffix?: string;
  /** πεδίο του ExercisePoint που ζωγραφίζεται (το 'reps' διαβάζει maxReps) */
  field: 'maxReps' | 'topWeight' | 'e1rm' | 'volume' | 'hold';
}

/** Μία πηγή αλήθειας για τα 4 δυνατά metrics — ποια tabs φαίνονται το
 * αποφασίζει ο caller (`metrics` prop), εδώ ζει μόνο ο ορισμός τους.
 * Fast-refresh warning αναμενόμενο (ίδιο μοτίβο με button.tsx/buttonVariants). */
// eslint-disable-next-line react-refresh/only-export-components
export const METRIC_OPTIONS: Record<ChartMetric, MetricOption> = {
  reps: { key: 'reps', labelKey: 'exercises.detail.reps', prType: 'max_reps', unitless: true, field: 'maxReps' },
  topWeight: { key: 'topWeight', labelKey: 'progress.topWeight', prType: 'max_weight', field: 'topWeight' },
  e1rm: { key: 'e1rm', labelKey: 'progress.e1rm', prType: 'e1rm', field: 'e1rm' },
  volume: { key: 'volume', labelKey: 'progress.volume', prType: 'session_volume', field: 'volume' },
  hold: { key: 'hold', labelKey: 'progress.hold', prType: 'max_hold', unitless: true, suffix: 's', field: 'hold' },
};

/** exposed για fetch-side χρήση (πόσες μέρες να ζητήσει ο caller). */
export { CHART_RANGE_DAYS };

/** Τι μετράει η σειρά σε άσκηση σωματικού βάρους· `plain` σε όλες τις άλλες. */
export type ChartLoad = 'plain' | 'total' | 'added';

/**
 * Ποιο αποθηκευμένο ρεκόρ συγκρίνεται με τη σειρά, στην ίδια κλίμακα: το συνολικό φορτίο με το
 * συνολικό ρεκόρ, το πρόσθετο με το πρόσθετο. Ο όγκος στα ρεκόρ μετράει πάντα και το σώμα, άρα σε
 * σειρά «μόνο πρόσθετο» δεν έχει γραμμή.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function prTypeFor(metric: ChartMetric, load: ChartLoad): PRType | null {
  if (load === 'total' && metric === 'topWeight') return 'max_total_load';
  if (load === 'total' && metric === 'e1rm') return 'e1rm_total';
  if (load === 'added' && metric === 'volume') return null;
  return METRIC_OPTIONS[metric].prType;
}

/**
 * Ποια metric tabs έχουν πραγματικά δεδομένα. Μια άσκηση hold (planche) δεν
 * έχει top weight/reps — η προεπιλογή «top set» θα έδειχνε άδειο chart ενώ
 * υπάρχει ιστορικό. Χωρίς κανένα δεδομένο γυρνά όλα τα tabs (empty state).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function resolveMetrics(
  metrics: ChartMetric[],
  metric: ChartMetric,
  points: ReadonlyArray<Partial<Record<MetricOption['field'], number | null>>>,
): { tabs: ChartMetric[]; active: ChartMetric } {
  const hasData = (m: ChartMetric) =>
    points.some((p) => {
      const v = p[METRIC_OPTIONS[m].field];
      return v != null && (m !== 'volume' || v > 0);
    });
  const withData = metrics.filter(hasData);
  if (withData.length === 0) return { tabs: metrics.filter((m) => m !== 'hold'), active: metric };
  return { tabs: withData, active: withData.includes(metric) ? metric : withData[0]! };
}

interface ExerciseProgressChartProps {
  /** Ωμά σημεία σε kg (getExerciseProgress) — η μετατροπή μονάδας γίνεται εδώ. */
  rawPoints: ExercisePoint[];
  /** Έχει γίνει έστω μία φορά, ακόμα κι αν είναι έξω από το διάστημα που φαίνεται. */
  hasHistory?: boolean;
  /** PRs ΗΔΗ φιλτραρισμένα στην τρέχουσα άσκηση. */
  prs: PersonalRecord[];
  unit: WeightUnit;
  /** Ποια metrics φαίνονται ως tabs, με τη σειρά. */
  metrics: ChartMetric[];
  metric: ChartMetric;
  onMetricChange: (m: ChartMetric) => void;
  range: ChartRangeKey;
  /** undefined = χωρίς selector (fixed range, καθορισμένο απ' έξω). */
  onRangeChange?: (r: ChartRangeKey) => void;
  /** Άσκηση σωματικού βάρους: το φορτίο είναι σώμα + πρόσθετο, όπου ξέρουμε το σώμα. */
  isBodyweight?: boolean;
  className?: string;
}

/**
 * Ενιαίο chart προόδου άσκησης — ήταν διπλωμένο σε ProgressPage +
 * ExerciseDetailPage (~90 σχεδόν πανομοιότυπες γραμμές, με μικρές
 * αναντιστοιχίες: το ExerciseDetailPage δεν είχε πραγματικό range-selector
 * ούτε tick-thinning σε μεγάλα εύρη, το ProgressPage δεν είχε το animated
 * "best" ticker). Ενοποιημένο εδώ κρατά ΚΑΙ τις δύο δυνατότητες παντού.
 */
export function ExerciseProgressChart({
  rawPoints,
  hasHistory = false,
  prs,
  unit,
  metrics,
  metric: requestedMetric,
  onMetricChange,
  range,
  onRangeChange,
  isBodyweight = false,
  className,
}: ExerciseProgressChartProps) {
  const { t } = useTranslation();
  const load: ChartLoad = !isBodyweight
    ? 'plain'
    : rawPoints.some((p) => p.addedOnly)
      ? 'added'
      : 'total';
  // Χωρίς πρόσθετο, το «καλύτερο σετ» είναι το σωματικό βάρος: μια ίσια γραμμή που δεν λέει τίποτα.
  const offered =
    load === 'total' && !rawPoints.some((p) => p.topAdded)
      ? metrics.filter((m) => m !== 'topWeight')
      : metrics;
  const { tabs, active: metric } = resolveMetrics(offered, requestedMetric, rawPoints);
  const option = METRIC_OPTIONS[metric];

  // Τα σημεία έρχονται σε kg (storage) — μετατρέπονται στη μονάδα του χρήστη
  // ΕΔΩ, μία φορά, ώστε το chart/PR-line/«best» να δουλεύουν όλα στην ίδια κλίμακα.
  const points = useMemo(
    () =>
      rawPoints.map((p) => ({
        ...p,
        topWeight: p.topWeight != null ? toDisplayWeight(p.topWeight, unit) : null,
        topAdded: p.topAdded != null ? toDisplayWeight(p.topAdded, unit) : null,
        e1rm: p.e1rm != null ? toDisplayWeight(p.e1rm, unit, 'computed') : null,
        volume: toDisplayWeight(p.volume, unit, 'computed'),
        maxReps: p.maxReps,
        hold: p.hold,
        bwEstimated: p.bwEstimated ?? false,
      })),
    [rawPoints, unit],
  );

  const withData = points.filter((p) => p[option.field] != null);
  const best = withData.length ? Math.max(...withData.map((p) => Number(p[option.field]))) : 0;
  const unitSuffix = option.suffix ?? (option.unitless ? t(option.labelKey) : unit);

  // Μπορεί να υπάρχουν πολλές live εγγραφές ίδιου τύπου (sync/import) — το
  // ρεκόρ είναι η μέγιστη, όχι η πρώτη που επιστρέφει η βάση.
  const prType = prTypeFor(metric, load);
  const sameType = prs.filter((r) => r.type === prType && r.deleted_at == null);
  const prRaw = sameType.length ? Math.max(...sameType.map((r) => r.value)) : null;
  const prValue =
    prRaw == null
      ? null
      : option.unitless
        ? prRaw
        : toDisplayWeight(prRaw, unit, metric === 'topWeight' ? 'load' : 'computed');

  // «127 kg» μόνο του δεν λέει πόσα ήταν στη ζώνη.
  const bestAdded =
    load === 'total' && metric === 'topWeight'
      ? withData.find((p) => p.topWeight === best)?.topAdded
      : null;
  const bodyPart = bestAdded ? Math.round((best - bestAdded) * 10) / 10 : null;

  return (
    <div className={className}>
      <div className="-mx-5 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
        {tabs.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={metric === m}
            onClick={() => onMetricChange(m)}
            className={cn(
              'min-h-9 shrink-0 rounded-full px-4 text-sm font-semibold transition-colors tap:min-h-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
              metric === m
                ? 'bg-foreground text-background'
                : 'bg-foreground/7 text-muted-foreground hover:text-foreground',
            )}
          >
            {t(METRIC_OPTIONS[m].labelKey)}
          </button>
        ))}
      </div>

      {withData.length < 2 ? (
        <div className="mt-3 rounded-2xl bg-card p-4.5 text-center text-sm text-muted-foreground">
          <p className="py-1.5">
            {hasHistory && range !== 'ALL'
              ? t('progress.sparseRange')
              : t(withData.length === 0 ? 'exercises.detail.noHistory' : 'progress.needMore')}
          </p>
          {hasHistory && onRangeChange && (
            <TimeRangeSelector value={range} onChange={onRangeChange} className="mt-3 justify-between" />
          )}
        </div>
      ) : (
        <div className="mt-3 rounded-2xl bg-card p-4.5 shadow-elevated">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <p
              data-testid="exercise-best-value"
              className="min-w-0 font-display text-3xl font-bold leading-none tracking-tight"
            >
              {formatNumber(best)}
              <span className="ml-1 font-sans text-[15px] font-normal tracking-normal text-muted-foreground">
                {unitSuffix}
                {bodyPart != null && ` (${bodyPart} + ${bestAdded})`}
              </span>
            </p>
            <p className="shrink-0 text-sm text-muted-foreground">
              {withData.length} {t('progress.sessions')}
            </p>
          </div>
          <div className="h-52 w-full">
            <Suspense fallback={<ChartSkeleton />}>
              <ExerciseProgressChartBody
                withData={withData}
                dataKey={option.field}
                unit={unit}
                unitless={!!option.unitless}
                suffix={option.suffix}
                labelKey={option.labelKey}
                prValue={prValue}
              />
            </Suspense>
          </div>
          {onRangeChange && (
            <TimeRangeSelector value={range} onChange={onRangeChange} className="mt-3 justify-between" />
          )}
          {load === 'added' && !option.unitless && (
            <p className="mt-3 text-xs text-muted-foreground">
              {t('progress.addedOnly')}{' '}
              <Link
                to={`/body?date=${rawPoints[0]!.date}`}
                className="font-medium text-primary underline-offset-2 hover:underline"
              >
                {t('progress.addedOnlyAction')}
              </Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
