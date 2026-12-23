import { lazy, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAppSettings } from '@/hooks/useAppSettings';
import { formatNumber } from '@/lib/number';
import { toDisplayWeight } from '@/lib/units';
import {
  getCategoryDistribution,
  getPRTimeline,
  getSkillStepTimeline,
  getTrainingHeatmap,
  getWeeklyCategorySets,
  getWeeklyFrequencySeries,
  getWeeklyVolumeSeries,
} from '@/lib/db/analyticsQueries';
import { getFeelTrend } from '@/lib/db/queries';
import { ChartCard } from '@/components/charts/ChartCard';
import { TimeRangeSelector } from '@/components/charts/TimeRangeSelector';
import { TrainingHeatmap } from './TrainingHeatmap';
import { categoryColor } from './categoryColors';
import { CHART_RANGE_DAYS, type ChartRangeKey } from '@/components/charts/timeRange';

const WeeklyVolumeChart = lazy(() =>
  import('./AnalyticsCharts.body').then((m) => ({ default: m.WeeklyVolumeChart })),
);
const FrequencyChart = lazy(() =>
  import('./AnalyticsCharts.body').then((m) => ({ default: m.FrequencyChart })),
);
const CategoryChart = lazy(() =>
  import('./AnalyticsCharts.body').then((m) => ({ default: m.CategoryChart })),
);
const WeeklyCategoryChart = lazy(() =>
  import('./AnalyticsCharts.body').then((m) => ({ default: m.WeeklyCategoryChart })),
);
const SkillStepsChart = lazy(() =>
  import('./AnalyticsCharts.body').then((m) => ({ default: m.SkillStepsChart })),
);
const PRTimelineChart = lazy(() =>
  import('./AnalyticsCharts.body').then((m) => ({ default: m.PRTimelineChart })),
);

const FeelChart = lazy(() => import('./FeelChart.body'));

/** Πάνω από 2 χρόνια εβδομαδιαίων μπαρών ο άξονας γίνεται θόρυβος. */
const MAX_WEEKS = 104;

function weeksForRange(range: ChartRangeKey): number {
  return Math.min(MAX_WEEKS, Math.max(4, Math.ceil(CHART_RANGE_DAYS[range] / 7)));
}

/** Όλα μαζί, αλλιώς τα γραφήματα εμφανίζονταν ένα ένα και έσπρωχναν το ένα το άλλο. */
async function loadAnalytics(range: ChartRangeKey) {
  const weeks = weeksForRange(range);
  const days = CHART_RANGE_DAYS[range];
  const [weekly, frequency, heatmap, weeklyCategories, categories, skillSteps, prs, feelTrend] =
    await Promise.all([
      getWeeklyVolumeSeries(weeks),
      getWeeklyFrequencySeries(weeks),
      getTrainingHeatmap(Math.min(52, weeks)),
      getWeeklyCategorySets(weeks),
      getCategoryDistribution(days),
      getSkillStepTimeline(days),
      getPRTimeline(days),
      getFeelTrend(days),
    ]);
  return { weekly, frequency, heatmap, weeklyCategories, categories, skillSteps, prs, feelTrend };
}

const NOTHING: Awaited<ReturnType<typeof loadAnalytics>> = {
  weekly: [],
  frequency: [],
  heatmap: [],
  weeklyCategories: [],
  categories: [],
  skillSteps: [],
  prs: [],
  feelTrend: [],
};

/**
 * Αναλυτικά προπόνησης στην Πρόοδο: εβδομαδιαίος όγκος, συχνότητα, κατανομή
 * σετ ανά κατηγορία και σωρευτικά PR — όλα από τα ίδια logged σετ, στην ίδια
 * μονάδα με το υπόλοιπο app. Επιστρέφει `null` όταν δεν υπάρχει κανένα
 * δεδομένο (καμία ψεύτικη μηδενική γραμμή).
 */
export function TrainingAnalytics() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const [range, setRange] = useState<ChartRangeKey>('3M');

  const { weekly, frequency, heatmap, weeklyCategories, categories, skillSteps, prs, feelTrend } =
    useLiveQuery(() => loadAnalytics(range), [range], NOTHING);
  const feel = useMemo(() => feelTrend.filter((p) => p.feel != null), [feelTrend]);

  const weeklyData = useMemo(
    () =>
      weekly.map((p) => ({
        ...p,
        volume: toDisplayWeight(p.volume, unit, 'computed'),
      })),
    [weekly, unit],
  );
  const categoryData = useMemo(
    () =>
      categories.map((c) => ({
        label: t(`workout.category.${c.category}`, { defaultValue: c.category }),
        sets: c.sets,
        volume: toDisplayWeight(c.volume, unit, 'computed'),
      })),
    [categories, t, unit],
  );

  const categoryLabels = useMemo(
    () =>
      Object.fromEntries(
        [...new Set([...weeklyCategories.flatMap((p) => Object.keys(p.byCategory))])].map((c) => [
          c,
          t(`workout.category.${c}`, { defaultValue: c }),
        ]),
      ),
    [weeklyCategories, t],
  );
  const stackedCategories = useMemo(
    () => Object.keys(categoryLabels).sort(),
    [categoryLabels],
  );
  const weeklyCategoryData = useMemo(
    () => weeklyCategories.map((p) => ({ weekStart: p.weekStart, total: p.total, ...p.byCategory })),
    [weeklyCategories],
  );
  const hasWeeklyCategories = weeklyCategories.some((p) => p.total > 0);
  const activeDays = heatmap.filter((d) => d.sessions > 0).length;
  const hasHeatmap = activeDays > 0;
  const hasWeekly = weeklyData.some((p) => p.volume > 0);
  const hasFrequency = frequency.some((p) => p.sessions > 0);
  const hasCategories = categoryData.length > 0;
  const hasPRs = prs.length > 0;
  const hasSkillSteps = skillSteps.length > 0;
  const totalSteps = skillSteps.at(-1)?.cumulative ?? 0;

  if (!hasSkillSteps && !hasHeatmap && !hasWeeklyCategories && !hasWeekly && !hasFrequency && !hasCategories && !hasPRs) return null;

  const totalVolume = weeklyData.reduce((sum, p) => sum + p.volume, 0);
  const totalSessions = frequency.reduce((sum, p) => sum + p.sessions, 0);
  const totalSets = categoryData.reduce((sum, c) => sum + c.sets, 0);
  const totalPRs = prs.at(-1)?.cumulative ?? 0;

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold tracking-tight">
            {t('progress.analytics.title')}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('progress.analytics.hint')}</p>
        </div>
        <TimeRangeSelector value={range} onChange={setRange} />
      </div>

      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        {hasHeatmap && (
          <div className="min-w-0 md:col-span-2">
            <ChartCard
              title={t('progress.analytics.heatmap')}
              total={t('progress.analytics.activeDays', { count: activeDays })}
              hint={t('progress.analytics.heatmapHint')}
              height="h-auto"
            >
              <TrainingHeatmap
                days={heatmap}
                summary={`${t('progress.analytics.summaryHeatmap')}: ${activeDays}`}
              />
            </ChartCard>
          </div>
        )}

        {hasWeekly && (
          <ChartCard
            title={t('progress.analytics.weeklyVolume')}
            total={`${formatNumber(Math.round(totalVolume))} ${unit}`}
            hint={t('progress.analytics.weeklyVolumeHint')}
          >
            <WeeklyVolumeChart
              data={weeklyData}
              unit={unit}
              summary={`${t('progress.analytics.summaryVolume')}: ${formatNumber(Math.round(totalVolume))} ${unit}`}
            />
          </ChartCard>
        )}

        {hasFrequency && (
          <ChartCard
            title={t('progress.analytics.frequency')}
            total={t('progress.analytics.sessionsCount', { count: totalSessions })}
            hint={t('progress.analytics.frequencyHint')}
          >
            <FrequencyChart
              data={frequency}
              summary={`${t('progress.analytics.summaryFrequency')}: ${totalSessions}`}
            />
          </ChartCard>
        )}

        {hasWeeklyCategories && (
          <ChartCard
            title={t('progress.analytics.weeklyCategories')}
            total={t('workout.summary.sets', { count: totalSets })}
            hint={t('progress.analytics.weeklyCategoriesHint')}
            footer={
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {stackedCategories.map((c) => (
                  <li key={c} className="flex items-center gap-1">
                    <span
                      aria-hidden
                      className="h-2 w-2 rounded-full"
                      style={{ background: categoryColor(c) }}
                    />
                    {categoryLabels[c]}
                  </li>
                ))}
              </ul>
            }
          >
            <WeeklyCategoryChart
              data={weeklyCategoryData}
              categories={stackedCategories}
              labels={categoryLabels}
              summary={`${t('progress.analytics.summaryWeeklyCategories')}: ${totalSets}`}
            />
          </ChartCard>
        )}

        {hasCategories && (
          <ChartCard
            title={t('progress.analytics.categories')}
            total={t('workout.summary.sets', { count: totalSets })}
            hint={t('progress.analytics.categoriesHint')}
          >
            <CategoryChart
              data={categoryData}
              unit={unit}
              summary={`${t('progress.analytics.summaryCategories')}: ${totalSets}`}
            />
          </ChartCard>
        )}

        {hasPRs && (
          <ChartCard
            title={t('progress.analytics.prTimeline')}
            total={t('progress.analytics.prs', { count: totalPRs })}
            hint={t('progress.analytics.prTimelineHint')}
          >
            <PRTimelineChart
              data={prs}
              summary={`${t('progress.analytics.summaryPrs')}: ${totalPRs}`}
            />
          </ChartCard>
        )}

        {hasSkillSteps && (
          <ChartCard
            title={t('progress.analytics.skillSteps')}
            total={t('progress.analytics.steps', { count: totalSteps })}
            hint={t('progress.analytics.skillStepsHint')}
          >
            <SkillStepsChart
              data={skillSteps}
              summary={`${t('progress.analytics.summarySkillSteps')}: ${totalSteps}`}
            />
          </ChartCard>
        )}

        {feel.length > 1 && (
          <ChartCard
            title={t('progress.analytics.feel')}
            hint={t('progress.analytics.feelHint')}
          >
            <FeelChart data={feel} />
          </ChartCard>
        )}
      </div>
    </section>
  );
}
