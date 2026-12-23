import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartSkeleton } from '@/components/charts/ChartSkeleton';
import { Select } from '@/components/ui/input';
import { Card } from '@/components/ui/Section';
import type { BodyPoint } from '@/lib/db/queries';
import type { WeightUnit } from '@/lib/db/types';
import { formatRecentDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import { lengthUnitFor, toDisplayLength, toDisplayWeight } from '@/lib/units';
import { MEASUREMENT_FIELDS, type MeasurementField } from './bodyMeasurements';
import type { BodyDay } from './BodyTrendChart';

const BodyTrendChart = lazy(() => import('./BodyTrendChart'));

type Points = readonly BodyPoint[];
const same = (value: number) => value;

/** Μέρα με τη μέρα, από την πρώτη ως την τελευταία που γράφτηκε. */
function daysOf(trend: Points, key: keyof BodyPoint, display: (value: number) => number): BodyDay[] {
  const days = trend.map((p) => {
    const value = p[key] as number | null;
    return { date: p.date, value: value === null ? null : display(value) };
  });
  while (days.length > 0 && days[0]!.value === null) days.shift();
  while (days.length > 0 && days.at(-1)!.value === null) days.pop();
  return days;
}

/** Πού βρίσκεται τώρα κάτι που αλλάζει αργά, πόσο άλλαξε και από πότε. */
function Trend({
  title,
  days,
  show,
  headline,
  fromZero,
  action,
}: {
  title: string;
  days: readonly BodyDay[];
  show: (value: number) => string;
  /** Ό,τι δεν έχει νόημα ως «τελευταία τιμή», π.χ. τα βήματα. */
  headline?: (values: readonly number[]) => string;
  fromZero?: boolean;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  const values = days.flatMap((d) => (d.value === null ? [] : [d.value]));
  if (values.length === 0) return null;
  const change = Math.round((values.at(-1)! - values[0]!) * 10) / 10;
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-display text-lg font-bold leading-tight tracking-tight">{title}</h2>
        {action}
      </div>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="font-display text-[2.1rem] font-bold leading-none tracking-tight">
          {headline ? headline(values) : show(values.at(-1)!)}
        </span>
        {!headline && change !== 0 && (
          <span className="text-[15px] text-muted-foreground">
            {t('body.since', {
              change: `${change > 0 ? '+' : '−'}${show(Math.abs(change))}`,
              date: formatRecentDay(days[0]!.date),
            })}
          </span>
        )}
      </p>
      {values.length > 1 && (
        <div className="mt-4 h-44 w-full">
          <Suspense fallback={<ChartSkeleton />}>
            <BodyTrendChart days={days} label={title} show={show} fromZero={fromZero} />
          </Suspense>
        </div>
      )}
    </Card>
  );
}

export function WeightTrend({ trend, unit }: { trend: Points; unit: WeightUnit }) {
  const { t } = useTranslation();
  return (
    <Trend
      title={t('body.weight')}
      days={daysOf(trend, 'weight', (kg) => toDisplayWeight(kg, unit, 'body'))}
      show={(value) => `${formatNumber(value)} ${unit}`}
    />
  );
}

export function BodyFatTrend({ trend }: { trend: Points }) {
  const { t } = useTranslation();
  return (
    <Trend
      title={t('body.bodyFat')}
      days={daysOf(trend, 'bodyFatPct', same)}
      show={(value) => `${formatNumber(value)}%`}
    />
  );
}

export function StepsTrend({ trend }: { trend: Points }) {
  const { t } = useTranslation();
  return (
    <Trend
      title={t('body.steps')}
      days={daysOf(trend, 'steps', same)}
      show={formatNumber}
      headline={(values) =>
        t('body.stepsMean', {
          number: formatNumber(Math.round(values.reduce((sum, v) => sum + v, 0) / values.length)),
        })
      }
      fromZero
    />
  );
}

export function MeasurementTrend({ trend, unit }: { trend: Points; unit: WeightUnit }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<MeasurementField | null>(null);
  const measured = MEASUREMENT_FIELDS.filter((f) => trend.some((p) => p[f.pointKey] !== null));
  const field = measured.find((f) => f.key === chosen) ?? measured[0];
  if (!field) return null;
  const length = lengthUnitFor(unit);
  return (
    <Trend
      title={t('body.measurements')}
      days={daysOf(trend, field.pointKey, (cm) => toDisplayLength(cm, length))}
      show={(value) => `${formatNumber(value)} ${length}`}
      action={
        <Select
          value={field.key}
          onChange={(e) => setChosen(e.target.value as MeasurementField)}
          aria-label={t('body.selectMeasurement')}
          className="-mt-2 w-auto max-w-[60%]"
        >
          {measured.map((f) => (
            <option key={f.key} value={f.key}>
              {t(f.labelKey)}
            </option>
          ))}
        </Select>
      }
    />
  );
}
