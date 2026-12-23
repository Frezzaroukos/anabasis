import { cn } from '@/lib/utils';

const W = 350;
const H = 112;
const FLAG = 20;

/** Μια σκάλα skill ως πραγματική σκάλα: τα γεμάτα σκαλιά έγιναν, η σημαία είναι στο τέλος. */
export function SkillStairs({
  done,
  total,
  className,
}: {
  done: number;
  total: number;
  className?: string;
}) {
  const run = (W - 4) / total;
  const rise = (H - FLAG - 6) / total;
  const y = (step: number) => H - 3 - step * rise;
  const stairs = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => `V${y(from + i + 1)}h${run}`).join('');
  const x = 2 + done * run;
  const mastered = done >= total;
  const top = 2 + (total - 0.5) * run;
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${W} ${H}`}
      className={cn('block w-full overflow-visible', className)}
      fill="none"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {done > 0 && (
        <path
          d={`M2 ${H - 3}${stairs(0, done)}V${H - 3}Z`}
          fill={`hsl(var(${mastered ? '--gold' : '--primary'}) / 0.13)`}
        />
      )}
      {!mastered && (
        <path
          d={`M${x} ${y(done)}${stairs(done, total)}`}
          stroke="hsl(var(--muted-foreground))"
          strokeOpacity=".4"
          strokeWidth="2.6"
        />
      )}
      <path
        d={`M2 ${H - 3}${stairs(0, done)}`}
        stroke={`hsl(var(${mastered ? '--gold' : '--primary-text'}))`}
        strokeWidth="3.4"
      />
      <path
        d={`M${top} ${y(total)}v-${FLAG}h13l-4 5 4 5h-13`}
        stroke="hsl(var(--gold))"
        strokeWidth="2.4"
        fill={mastered ? 'hsl(var(--gold))' : 'none'}
      />
      {!mastered && (
        <circle
          cx={x + run / 2}
          cy={y(done + 1)}
          r="6.5"
          fill="hsl(var(--card))"
          stroke="hsl(var(--primary-text))"
          strokeWidth="4"
        />
      )}
    </svg>
  );
}
