import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ACTIVE_DOT,
  CHART_GRID,
  CHART_MOTION,
  CHART_STROKE,
  CHART_STROKE_WIDTH,
  TOOLTIP_STYLE,
} from '@/components/charts/chartTheme';
import { dateAxis } from '@/components/charts/timeRange';
import { valueAxis, valuesOf } from '@/components/charts/valueAxis';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';

export interface BodyDay {
  date: string;
  /** null: εκείνη τη μέρα δεν γράφτηκε τίποτα. */
  value: number | null;
}

/** Μία μέτρηση του σώματος μέσα στον χρόνο. */
export default function BodyTrendChart({
  days,
  label,
  show,
  fromZero = false,
}: {
  days: readonly BodyDay[];
  label: string;
  show: (value: number) => string;
  fromZero?: boolean;
}) {
  const values = valuesOf(days, 'value');
  return (
    <div role="img" aria-label={label} className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={[...days]} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
          <XAxis {...dateAxis(days)} />
          <YAxis {...valueAxis(fromZero ? [0, ...values] : values, { format: formatNumber })} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={(day: string) => formatDay(day)}
            formatter={(value: number) => [show(value), label]}
          />
          <Line
            {...CHART_MOTION}
            type="monotone"
            dataKey="value"
            stroke={CHART_STROKE}
            strokeWidth={CHART_STROKE_WIDTH}
            dot={false}
            activeDot={ACTIVE_DOT}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
