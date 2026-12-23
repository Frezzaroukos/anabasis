import { formatDay, localNoon } from '@/lib/format';
import { CHART_TICK } from './chartTheme';

/**
 * Κοινή πηγή αλήθειας για το χρονικό εύρος των charts (ARCHITECTURE-V4 §7):
 * 1M/3M/6M/1Y/All — οι μέρες πίσω από κάθε επιλογή ΚΑΙ η πυκνότητα των ticks.
 * Ξεχωριστό module από το component ώστε τα consumers να παίρνουν σταθερές/
 * helpers χωρίς να «σπάει» το React Fast Refresh του selector.
 */
export const CHART_RANGE_KEYS = ['1M', '3M', '6M', '1Y', 'ALL'] as const;
export type ChartRangeKey = (typeof CHART_RANGE_KEYS)[number];

export const CHART_RANGE_DAYS: Record<ChartRangeKey, number> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
  ALL: 3650,
};

export const CHART_RANGE_LABEL_KEY: Record<ChartRangeKey, string> = {
  '1M': 'progress.range.1m',
  '3M': 'progress.range.3m',
  '6M': 'progress.range.6m',
  '1Y': 'progress.range.1y',
  ALL: 'progress.range.all',
};

const YEAR_MS = 366 * 86_400_000;

/**
 * Ο άξονας ημερομηνιών κάθε γραφήματος: όσες ετικέτες χωρούν στο πλάτος, σε ίσες
 * αποστάσεις. Γράφει μέρα και μήνα· μήνα και έτος μόνο όταν τα σημεία απλώνονται
 * πάνω από χρόνο, αλλιώς ο ίδιος μήνας εμφανιζόταν δύο και τρεις φορές στη σειρά.
 */
export function dateAxis(points: ReadonlyArray<object>, key = 'date') {
  const dayAt = (index: number) =>
    localNoon(String((points.at(index) as Record<string, unknown> | undefined)?.[key])).getTime();
  const style = dayAt(-1) - dayAt(0) > YEAR_MS ? 'month' : 'short';
  return {
    dataKey: key,
    tickFormatter: (day: string) => formatDay(day, style),
    interval: 'equidistantPreserveStart',
    minTickGap: 12,
    // Η τελευταία ετικέτα κεντράρεται στο τελευταίο σημείο: χωρίς περιθώριο κοβόταν.
    padding: { right: 14 },
    tick: CHART_TICK,
    axisLine: false,
    tickLine: false,
  } as const;
}
