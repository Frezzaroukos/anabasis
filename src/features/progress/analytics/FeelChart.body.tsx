import { useTranslation } from 'react-i18next';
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
import type { FeelPoint } from '@/lib/db/queries';
import type { SessionFeel } from '@/lib/db/types';
import { FeelIcon } from '@/components/FeelIcon';
import { FEELS } from '@/lib/domain/feel';
import { formatDay } from '@/lib/format';

interface TickProps {
  x: number;
  y: number;
  payload: { value: SessionFeel };
}

function FaceTick({ x, y, payload }: TickProps) {
  return (
    <FeelIcon
      feel={payload.value}
      x={x - 18}
      y={y - 8}
      width={16}
      height={16}
      color="hsl(var(--muted-foreground))"
    />
  );
}

/** Πώς ένιωθε ο χρήστης σε κάθε προπόνηση, όπως το βαθμολόγησε ο ίδιος (1 έως 5). */
export default function FeelChart({ data }: { data: FeelPoint[] }) {
  const { t } = useTranslation();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} syncWithTicks />
        <XAxis {...dateAxis(data)} />
        <YAxis
          domain={[1, 5]}
          padding={{ top: 6, bottom: 10 }}
          ticks={[...FEELS]}
          interval={0}
          tick={FaceTick}
          width={28}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          labelFormatter={(d: string) => formatDay(d)}
          formatter={(v: SessionFeel) => [t(`workout.feelScale.${v}`), null]}
        />
        <Line
          {...CHART_MOTION}
          type="monotone"
          dataKey="feel"
          stroke={CHART_STROKE}
          strokeWidth={CHART_STROKE_WIDTH}
          dot={{ r: 3, fill: 'hsl(var(--primary))', strokeWidth: 0 }}
          activeDot={ACTIVE_DOT}
          connectNulls
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
