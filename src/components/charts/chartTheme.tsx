/**
 * Κοινή όψη για όλα τα γραφήματα. Ό,τι ανεβαίνει με προπονήσεις ζωγραφίζεται σε
 * σκαλοπάτια (`CLIMB`): μια επίδοση ισχύει μέχρι την επόμενη, δεν μεγαλώνει ενδιάμεσα.
 * Ό,τι αλλάζει μόνο του, όπως το βάρος σώματος, μένει γραμμή.
 */

export const CLIMB = 'stepAfter' as const;
export const CHART_STROKE = 'hsl(var(--primary))';
export const CHART_STROKE_WIDTH = 2.6;
export const CHART_GRID = 'hsl(var(--border) / 0.6)';
export const CHART_TICK = {
  fill: 'hsl(var(--muted-foreground))',
  fontSize: 12,
  fontVariantNumeric: 'tabular-nums',
} as const;
export const CHART_GOLD = 'hsl(var(--gold))';

/** Για κάθε <Line>/<Area>/<Bar>. Το Recharts αγνοεί το «λιγότερη κίνηση» του συστήματος. */
export const CHART_MOTION = {
  isAnimationActive: !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  animationDuration: 500,
} as const;

/** id που περνάς σε fill="url(#…)" του <Area>. */
export const ACCENT_FILL_ID = 'anabasis-accent-fill';
export const GOLD_FILL_ID = 'anabasis-gold-fill';

/** Το σημείο που αγγίζεις, με δακτύλιο ώστε να ξεχωρίζει από τη γραμμή. */
export const ACTIVE_DOT = {
  r: 5,
  strokeWidth: 2,
  stroke: 'hsl(var(--card))',
} as const;

/** Κάθετη crosshair γραμμή στο hover — προαιρετικό, πέρασέ το στο Tooltip `cursor`. */
export const CHART_CURSOR = {
  stroke: 'hsl(var(--border))',
  strokeWidth: 1,
  strokeDasharray: '3 3',
} as const;

/** Διακεκομμένη γραμμή αναφοράς (π.χ. PR) — μία πηγή για το strokeDasharray. */
export const REFERENCE_LINE_DASH = '4 3';

/** Βάλε ΜΙΑ φορά μέσα στο chart (πριν τα Area/Line) τα κοινά gradients. */
export function ChartGradientDefs() {
  return (
    <defs>
      <linearGradient id={ACCENT_FILL_ID} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.22} />
        <stop offset="45%" stopColor="hsl(var(--primary))" stopOpacity={0.07} />
        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
      </linearGradient>
      <linearGradient id={GOLD_FILL_ID} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="hsl(var(--gold))" stopOpacity={0.18} />
        <stop offset="45%" stopColor="hsl(var(--gold))" stopOpacity={0.06} />
        <stop offset="100%" stopColor="hsl(var(--gold))" stopOpacity={0} />
      </linearGradient>
    </defs>
  );
}

export const TOOLTIP_STYLE = {
  backgroundColor: 'hsl(var(--elevated))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 'var(--radius)',
  color: 'hsl(var(--foreground))',
  fontSize: 13,
  padding: '8px 12px',
} as const;
