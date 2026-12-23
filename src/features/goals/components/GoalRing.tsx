import { cn } from '@/lib/utils';

/** Δακτύλιος προόδου ενός στόχου, με το ποσοστό στη μέση. */
export function GoalRing({
  ratio,
  completed = false,
  size = 64,
  thickness = 6,
  className,
}: {
  /** 0..1 — ήδη κομμένο στο 1 από τον υπολογισμό προόδου. */
  ratio: number;
  completed?: boolean;
  size?: number;
  thickness?: number;
  className?: string;
}) {
  const pct = Math.min(1, Math.max(0, ratio));
  const r = (size - thickness) / 2;
  const circumference = 2 * Math.PI * r;

  return (
    <div className={cn('relative inline-flex shrink-0 items-center justify-center', className)}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="hsl(var(--muted))"
          strokeWidth={thickness}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`hsl(var(${completed ? '--gold' : '--primary'}))`}
          strokeWidth={thickness}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - pct)}
          className="transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
        />
      </svg>
      <span
        className={cn(
          'absolute text-sm font-bold',
          completed ? 'text-gold-strong' : 'text-foreground',
        )}
      >
        {Math.round(pct * 100)}%
      </span>
    </div>
  );
}
