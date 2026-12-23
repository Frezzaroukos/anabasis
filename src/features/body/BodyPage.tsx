import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { LoadingState } from '@/components/ui/loading-state';
import { Card, SectionTitle } from '@/components/ui/Section';
import { useAppSettings } from '@/hooks/useAppSettings';
import { getBodyTrend, getBodyweightLoads, localDay, type BodyweightLoad } from '@/lib/db/queries';
import { listRecentBodyMetrics } from '@/lib/db/workoutHelpers';
import type { WeightUnit } from '@/lib/db/types';
import { formatWeight } from '@/lib/units';
import { cn } from '@/lib/utils';
import { MEASUREMENT_FIELDS } from './bodyMeasurements';
import { BodyFatTrend, MeasurementTrend, StepsTrend, WeightTrend } from './BodyTrends';
import { LogBody } from './LogBody';
import { RecentBody } from './RecentBody';

const TREND_DAYS = 365;

/** Βάρος και μετρήσεις: πού είσαι, η σημερινή τιμή, και όσα έχεις γράψει. */
export function BodyPage() {
  const { t } = useTranslation();
  const unit = useAppSettings()?.weight_unit ?? 'kg';
  const today = localDay();
  // «Γράψε πόσο ζύγιζες τότε» από το γράφημα μιας άσκησης ανοίγει κατευθείαν στη σωστή μέρα.
  const asked = useSearchParams()[0].get('date') ?? '';
  const [day, setDay] = useState(
    /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < today ? asked : today,
  );
  const [shown, setShown] = useState(5);
  const data = useLiveQuery(async () => {
    const [trend, recent, loads] = await Promise.all([
      getBodyTrend(TREND_DAYS),
      listRecentBodyMetrics(shown + 1),
      getBodyweightLoads(5),
    ]);
    return { trend, recent, loads };
  }, [shown]);
  if (!data) return <LoadingState label={t('common.loading')} />;

  const { trend, recent, loads } = data;
  const more = trend.some(
    (p) =>
      p.bodyFatPct != null ||
      p.steps != null ||
      MEASUREMENT_FIELDS.some((f) => p[f.pointKey] != null),
  );
  return (
    <div className="space-y-4 md:space-y-5">
      <PageHeader title={t('body.title')} />
      <div className="grid grid-cols-1 gap-4 md:grid-flow-dense md:grid-cols-2 md:items-start md:gap-5">
        <WeightTrend trend={trend} unit={unit} />
        <LogBody
          day={day}
          onDay={setDay}
          unit={unit}
          first={!trend.some((p) => p.weight != null)}
          more={more}
          className={cn(more && 'md:row-span-2')}
        />
        <BodyFatTrend trend={trend} />
        <StepsTrend trend={trend} />
        <MeasurementTrend trend={trend} unit={unit} />
        <RecentBody
          entries={recent.slice(0, shown)}
          onMore={recent.length > shown ? () => setShown((n) => n + 20) : undefined}
          unit={unit}
          onEdit={(chosen) => {
            setDay(chosen);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
        <Loads loads={loads} unit={unit} />
      </div>
    </div>
  );
}

/** Έλξεις, βυθίσεις και ό,τι άλλο σηκώνει και το σώμα: τι φορτίο ήταν στ' αλήθεια. */
function Loads({ loads, unit }: { loads: readonly BodyweightLoad[]; unit: WeightUnit }) {
  const { t } = useTranslation();
  if (loads.length === 0) return null;
  return (
    <Card>
      <SectionTitle className="mb-0.5">{t('body.bodyweightLoad')}</SectionTitle>
      <p className="text-sm text-muted-foreground">{t('body.bodyweightLoadHint')}</p>
      <ul className="mt-1 divide-y divide-border/70">
        {loads.map(({ exerciseId, name, loadKg, addedKg }) => (
          <li key={exerciseId}>
            <Link
              to={`/exercises/${exerciseId}`}
              className="flex min-h-13 items-center justify-between gap-3 rounded-md py-2 hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 truncate font-medium">{name}</span>
              <span className="shrink-0 text-right leading-tight">
                <span className="block font-semibold tabular-nums">{formatWeight(loadKg, unit)}</span>
                <span className="block text-sm tabular-nums text-muted-foreground">
                  {formatWeight(loadKg - addedKg, unit, { withUnit: false })} +{' '}
                  {formatWeight(addedKg, unit, { withUnit: false })}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
