import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Label,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { WeightUnit } from '@/lib/db/types';
import {
  CLIMB,
  ACCENT_FILL_ID,
  ACTIVE_DOT,
  CHART_CURSOR,
  CHART_GOLD,
  CHART_GRID,
  CHART_MOTION,
  CHART_STROKE,
  CHART_STROKE_WIDTH,
  CHART_TICK,
  ChartGradientDefs,
  REFERENCE_LINE_DASH,
  TOOLTIP_STYLE,
} from './chartTheme';
import { dateAxis } from './timeRange';
import { formatDay } from '@/lib/format';

/**
 * Lazy recharts σώμα του ExerciseProgressChart. Τα tabs/«best» ticker/έλεγχος
 * «λίγα σημεία» μένουν στον γονέα (eager)· εδώ μόνο ο καμβάς του γραφήματος,
 * ώστε το 406kB recharts chunk να μπαίνει μόνο όταν πράγματι δείχνουμε γράφημα.
 */
export default function ExerciseProgressChartBody({
  withData,
  dataKey,
  unit,
  unitless,
  suffix,
  labelKey,
  prValue,
}: {
  withData: Array<Record<string, unknown>>;
  dataKey: string;
  unit: WeightUnit;
  unitless: boolean;
  suffix?: string;
  labelKey: string;
  prValue: number | null;
}) {
  const { t } = useTranslation();
  // Η ετικέτα του ρεκόρ πάει στην άλλη άκρη από το σημείο του, αλλιώς πέφτει πάνω στην καμπύλη.
  const recordIsEarly =
    withData.findIndex((point) => point[dataKey] === prValue) < withData.length / 2;
  return (
    <div role="img" aria-label={`${t(labelKey)} (${withData.length})`} className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={withData} margin={{ top: 4, right: 6, bottom: 0, left: -18 }}>
        <ChartGradientDefs />
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis {...dateAxis(withData)} />
        <YAxis
          domain={['dataMin - 2', 'dataMax + 2']}
          tick={CHART_TICK}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          cursor={CHART_CURSOR}
          contentStyle={TOOLTIP_STYLE}
          labelFormatter={(d: string) => formatDay(d)}
          formatter={(v: number, _n, item) => {
            const estimated =
              !unitless && (item as { payload?: { bwEstimated?: boolean } } | undefined)?.payload?.bwEstimated;
            const base = suffix ? `${v}${suffix}` : unitless ? `${v}` : `${v} ${unit}`;
            return [estimated ? `${base} · ${t('progress.bwEstimated')}` : base, t(labelKey)];
          }}
        />
        {prValue != null && (
          <ReferenceLine y={prValue} stroke={CHART_GOLD} strokeDasharray={REFERENCE_LINE_DASH}>
            <Label
              value={`PR ${prValue}${suffix ?? (unitless ? '' : ` ${unit}`)}`}
              position={recordIsEarly ? 'insideTopRight' : 'insideTopLeft'}
              fill={CHART_GOLD}
              className="text-xs"
            />
          </ReferenceLine>
        )}
        <Area
          {...CHART_MOTION}
          type={CLIMB}
          dataKey={dataKey}
          stroke={CHART_STROKE}
          strokeWidth={CHART_STROKE_WIDTH}
          fill={`url(#${ACCENT_FILL_ID})`}
          dot={{ r: 2, fill: 'hsl(var(--primary))', strokeWidth: 0 }}
          activeDot={ACTIVE_DOT}
          connectNulls
        />
      </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
