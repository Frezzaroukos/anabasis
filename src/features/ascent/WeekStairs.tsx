import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ClimbDay } from '@/lib/db/ascent';
import { localDay } from '@/lib/db/queries';
import { toMeters } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';
import { weekOf } from './week';

const W = 350;
const STEP = W / 7;

/** Η εβδομάδα ως σκάλα: μέρα με προπόνηση ανεβαίνει, μέρα ξεκούρασης μένει επίπεδη. */
export function WeekStairs({ days }: { days: readonly ClimbDay[] | undefined }) {
  const { t, i18n } = useTranslation();
  const today = localDay();
  const week = useMemo(() => weekOf(new Date(), days ?? []), [days]);
  const total = week.reduce((sum, d) => sum + d.points, 0);
  // Χωρίς προπόνηση δεν υπάρχει σκάλα, άρα ούτε ο χώρος της.
  const H = total > 0 ? 64 : 20;

  let y = H - 4;
  let climbed = `M1.5 ${y}`;
  const gains: { x: number; y: number; m: number; key: string }[] = [];
  const done = week.filter((d) => d.key <= today);
  done.forEach((d, i) => {
    if (d.points > 0) {
      y -= (d.points / total) * (H - 24);
      climbed += `V${y.toFixed(1)}`;
      gains.push({ x: (i + 0.5) * STEP, y, m: toMeters(d.points), key: d.key });
    }
    climbed += `H${((i + 1) * STEP - (i === 6 ? 1.5 : 0)).toFixed(1)}`;
  });
  const rest = done.length < 7 ? `M${done.length * STEP} ${y}H${W}` : '';

  return (
    <div>
      <svg
        role="img"
        aria-label={t('ascent.weekLabel', {
          count: gains.length,
          meters: formatNumber(toMeters(total)),
        })}
        viewBox={`0 0 ${W} ${H}`}
        className={cn('block w-full overflow-visible', !days && 'invisible')}
      >
        {rest && (
          <path
            d={rest}
            fill="none"
            stroke="hsl(var(--muted-foreground))"
            strokeOpacity=".45"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray="1 6"
          />
        )}
        <path
          d={climbed}
          fill="none"
          stroke="hsl(var(--primary-text))"
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {gains.map((g) => (
          <text
            key={g.key}
            x={g.x}
            y={g.y - 7}
            textAnchor="middle"
            className="fill-foreground text-[12.5px] font-semibold tabular-nums"
          >
            +{formatNumber(g.m)}
          </text>
        ))}
      </svg>
      <div className="mt-1 grid grid-cols-7">
        {week.map(({ date, key }) => (
          <Link
            key={key}
            to={`/calendar?day=${key}`}
            aria-label={date.toLocaleDateString(i18n.resolvedLanguage, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
            aria-current={key === today ? 'date' : undefined}
            className="flex items-center justify-center rounded-md py-1.5 text-[13px] leading-none text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring aria-[current]:font-bold aria-[current]:text-foreground tap:min-h-11"
          >
            {date.toLocaleDateString(i18n.resolvedLanguage, { weekday: 'narrow' })}
          </Link>
        ))}
      </div>
    </div>
  );
}
