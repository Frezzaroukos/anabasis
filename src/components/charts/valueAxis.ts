import { CHART_TICK } from './chartTheme';

const ROUND_STEPS = [0.5, ...[1, 10, 100, 1e3, 1e4].flatMap((n) => [n, 2 * n, 5 * n])];

/** Ρυθμός: βήματα σε δευτερόλεπτα που διαβάζονται ως λεπτά. */
export const PACE_STEPS = [5, 10, 15, 30, 60, 120, 300, 600];

/**
 * Κάθετος άξονας με το πολύ πέντε στρογγυλούς αριθμούς που χωρούν όλα τα σημεία. Με τον
 * έτοιμο άξονα του Recharts ένα βάρος από 74,5 ως 76,3 έγραφε 73.5, 74.45, 75.4, 76.35.
 */
export function valueAxis(
  values: readonly number[],
  { steps = ROUND_STEPS, format = String }: { steps?: readonly number[]; format?: (value: number) => string } = {},
) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = steps.find((s) => Math.ceil(max / s) - Math.floor(min / s) <= 4) ?? steps.at(-1)!;
  let from = Math.floor(min / step);
  let to = Math.ceil(max / step);
  // Όλα τα σημεία πάνω σε μία γραμμή: μία από κάτω και μία από πάνω, όχι στην άκρη.
  if (from === to) {
    from = Math.max(0, from - 1);
    to += 1;
  }
  const ticks = Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
  return {
    ticks,
    domain: [ticks[0]!, ticks.at(-1)!] as [number, number],
    interval: 0 as const,
    tick: CHART_TICK,
    tickFormatter: format,
    axisLine: false,
    tickLine: false,
    width: Math.max(...ticks.map((v) => format(v).length)) * 7 + 12,
  };
}

/** Οι τιμές ενός πεδίου που υπάρχουν στ' αλήθεια. */
export const valuesOf = (points: ReadonlyArray<object>, key: string): number[] =>
  points
    .map((point) => (point as Record<string, unknown>)[key])
    .filter((value): value is number => typeof value === 'number');
