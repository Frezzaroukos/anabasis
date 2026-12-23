import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { WeightUnit } from '@/lib/db/types';
import {
  ACCENT_FILL_ID,
  ACTIVE_DOT,
  CHART_GOLD,
  CHART_GRID,
  CHART_MOTION,
  CHART_STROKE,
  CHART_STROKE_WIDTH,
  CHART_TICK,
  ChartGradientDefs,
  GOLD_FILL_ID,
  TOOLTIP_STYLE,
} from '@/components/charts/chartTheme';
import { categoryColor } from './categoryColors';
import { compactNumber } from '@/components/charts/format';
import { dateAxis } from '@/components/charts/timeRange';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import type { PRTimelinePoint } from '@/lib/db/analytics';

/**
 * Lazy recharts σώμα των analytics της Προόδου. Ένα chunk για τα τέσσερα
 * γραφήματα (volume/frequency/categories/PRs) — το recharts κατεβαίνει μόνο
 * όταν υπάρχει πραγματικά δεδομένο να ζωγραφιστεί.
 */

export interface WeeklyVolumeDatum {
  weekStart: string;
  volume: number;
  sets: number;
}

export interface FrequencyDatum {
  weekStart: string;
  sessions: number;
}

export interface CategoryDatum {
  label: string;
  sets: number;
  volume: number;
}

function ChartFrame({
  summary,
  children,
}: {
  summary: string;
  children: React.ReactElement;
}) {
  return (
    <div role="img" aria-label={summary} className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export function WeeklyVolumeChart({
  data,
  unit,
  summary,
}: {
  data: WeeklyVolumeDatum[];
  unit: WeightUnit;
  summary: string;
}) {
  const { t } = useTranslation();
  return (
    <ChartFrame summary={summary}>
      <BarChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis {...dateAxis(data, 'weekStart')} />
        <YAxis
          tick={CHART_TICK}
          axisLine={false}
          tickLine={false}
          width={40}
          tickFormatter={(v: number) => compactNumber(v)}
        />
        <Tooltip
          cursor={{ fill: 'hsl(var(--muted) / 0.35)' }}
          contentStyle={TOOLTIP_STYLE}
          labelFormatter={(d: string) => t('progress.analytics.weekOf', { date: formatDay(d) })}
          formatter={(v: number) => [
            `${formatNumber(Math.round(v))} ${unit}`,
            t('progress.analytics.volume'),
          ]}
        />
        <Bar {...CHART_MOTION} dataKey="volume" fill={CHART_STROKE} radius={[3, 3, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ChartFrame>
  );
}

export function FrequencyChart({
  data,
  summary,
}: {
  data: FrequencyDatum[];
  summary: string;
}) {
  const { t } = useTranslation();
  return (
    <ChartFrame summary={summary}>
      <BarChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis {...dateAxis(data, 'weekStart')} />
        <YAxis
          allowDecimals={false}
          tick={CHART_TICK}
          axisLine={false}
          tickLine={false}
          width={28}
        />
        <Tooltip
          cursor={{ fill: 'hsl(var(--muted) / 0.35)' }}
          contentStyle={TOOLTIP_STYLE}
          labelFormatter={(d: string) => t('progress.analytics.weekOf', { date: formatDay(d) })}
          formatter={(v: number) => [`${v}`, t('progress.analytics.sessions')]}
        />
        <Bar {...CHART_MOTION} dataKey="sessions" fill={CHART_STROKE} radius={[3, 3, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ChartFrame>
  );
}

export function CategoryChart({
  data,
  unit,
  summary,
}: {
  data: CategoryDatum[];
  unit: WeightUnit;
  summary: string;
}) {
  const { t } = useTranslation();
  return (
    <ChartFrame summary={summary}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={false}
          tick={CHART_TICK}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="label"
          width={76}
          tick={CHART_TICK}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: string) => (v.length > 11 ? `${v.slice(0, 10)}…` : v)}
        />
        <Tooltip
          cursor={{ fill: 'hsl(var(--muted) / 0.35)' }}
          contentStyle={TOOLTIP_STYLE}
          formatter={(v: number, _name, item) => {
            const volume = (item as { payload?: { volume?: number } } | undefined)?.payload
              ?.volume;
            return [
              `${v} ${t('progress.analytics.sets')}${
                volume != null ? ` · ${formatNumber(volume)} ${unit}` : ''
              }`,
              t('progress.analytics.categories'),
            ];
          }}
        />
        <Bar {...CHART_MOTION} dataKey="sets" fill={CHART_STROKE} radius={[0, 3, 3, 0]} maxBarSize={18} />
      </BarChart>
    </ChartFrame>
  );
}

export function PRTimelineChart({
  data,
  summary,
}: {
  data: PRTimelinePoint[];
  summary: string;
}) {
  const { t } = useTranslation();
  return (
    <ChartFrame summary={summary}>
      <AreaChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
        <ChartGradientDefs />
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis {...dateAxis(data)} />
        <YAxis
          allowDecimals={false}
          tick={CHART_TICK}
          axisLine={false}
          tickLine={false}
          width={28}
        />
        <Tooltip
          contentStyle={{ ...TOOLTIP_STYLE, maxWidth: 280 }}
          labelFormatter={(d: string) => formatDay(d)}
          formatter={(v: number, _name, item) => {
            const events = (
              item as
                | { payload?: { events?: Array<{ name: string; type: string }> } }
                | undefined
            )?.payload?.events;
            const detail =
              events
                ?.map((e) => `${e.name || '—'} · ${t(`history.pr.${e.type}`, { defaultValue: e.type })}`)
                .join(', ') ?? '';
            return [`${v} ${t('progress.analytics.prs')}`, detail];
          }}
        />
        <Area
          {...CHART_MOTION}
          type="stepAfter"
          dataKey="cumulative"
          stroke={CHART_GOLD}
          strokeWidth={CHART_STROKE_WIDTH}
          fill={`url(#${GOLD_FILL_ID})`}
          dot={{ r: 2.5, fill: CHART_GOLD, strokeWidth: 0 }}
          activeDot={{
            r: 5,
            strokeWidth: 2,
            stroke: 'hsl(var(--background))',
            fill: CHART_GOLD,
          }}
        />
      </AreaChart>
    </ChartFrame>
  );
}

export interface WeeklyCategoryDatum {
  weekStart: string;
  total: number;
  [category: string]: number | string;
}

export function WeeklyCategoryChart({
  data,
  categories,
  labels,
  summary,
}: {
  data: WeeklyCategoryDatum[];
  /** κατηγορίες που εμφανίζονται, με σταθερή σειρά στοίβας */
  categories: string[];
  labels: Record<string, string>;
  summary: string;
}) {
  const { t } = useTranslation();
  return (
    <ChartFrame summary={summary}>
      <BarChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis {...dateAxis(data, 'weekStart')} />
        <YAxis allowDecimals={false} tick={CHART_TICK} axisLine={false} tickLine={false} width={28} />
        <Tooltip
          cursor={{ fill: 'hsl(var(--muted) / 0.35)' }}
          contentStyle={TOOLTIP_STYLE}
          labelFormatter={(d: string) => t('progress.analytics.weekOf', { date: formatDay(d) })}
          formatter={(v: number, name: string) => [`${v}`, labels[name] ?? name]}
        />
        {categories.map((c, i) => (
          <Bar
            {...CHART_MOTION}
            key={c}
            dataKey={c}
            stackId="sets"
            fill={categoryColor(c)}
            maxBarSize={28}
            radius={i === categories.length - 1 ? [3, 3, 0, 0] : 0}
          />
        ))}
      </BarChart>
    </ChartFrame>
  );
}

/** Σωρευτικά βήματα skills — ίδιο step-area με το PR timeline, άλλο tooltip. */
export function SkillStepsChart({
  data,
  summary,
}: {
  data: PRTimelinePoint[];
  summary: string;
}) {
  const { t } = useTranslation();
  return (
    <ChartFrame summary={summary}>
      <AreaChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
        <ChartGradientDefs />
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis {...dateAxis(data)} />
        <YAxis allowDecimals={false} tick={CHART_TICK} axisLine={false} tickLine={false} width={28} />
        <Tooltip
          contentStyle={{ ...TOOLTIP_STYLE, maxWidth: 280 }}
          labelFormatter={(d: string) => formatDay(d)}
          formatter={(v: number, _name, item) => {
            const events = (
              item as { payload?: { events?: Array<{ name: string; type: string }> } } | undefined
            )?.payload?.events;
            const detail = events?.map((e) => `${e.type} · ${e.name}`).join(', ') ?? '';
            return [`${v} ${t('progress.analytics.steps')}`, detail];
          }}
        />
        <Area
          {...CHART_MOTION}
          type="stepAfter"
          dataKey="cumulative"
          stroke={CHART_STROKE}
          strokeWidth={CHART_STROKE_WIDTH}
          fill={`url(#${ACCENT_FILL_ID})`}
          dot={{ r: 2.5, fill: 'hsl(var(--primary))', strokeWidth: 0 }}
          activeDot={ACTIVE_DOT}
        />
      </AreaChart>
    </ChartFrame>
  );
}
