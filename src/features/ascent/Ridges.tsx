import { useId } from 'react';
import type { Mountain } from '@/lib/ascent';
import { cn } from '@/lib/utils';
import { HEIGHT, layersOf, SUMMIT, WIDTH } from './route';

/** Οι ράχες, από μακριά προς κοντά, με το τελευταίο φως στην κορυφή. */
export function Ridges({ mountain, className }: { mountain: Mountain; className?: string }) {
  const id = useId();
  const layers = layersOf(mountain.key);
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className={cn('absolute inset-0 h-full w-full', className)}
    >
      <defs>
        <linearGradient id={`${id}glow`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="hsl(var(--gold))" stopOpacity=".8" />
          <stop offset=".3" stopColor="hsl(var(--gold))" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}rock`}>
          {layers.map((d) => (
            <path key={d} d={d} />
          ))}
        </clipPath>
      </defs>
      <g transform={`translate(0 ${HEIGHT * (1 - SUMMIT)}) scale(1 ${SUMMIT})`}>
        {layers.map((d, i) => (
          <path key={d} d={d} fill={`hsl(var(--ridge-${i + 1}))`} />
        ))}
        <rect
          width={WIDTH}
          height={HEIGHT}
          fill={`url(#${id}glow)`}
          clipPath={`url(#${id}rock)`}
        />
      </g>
    </svg>
  );
}
