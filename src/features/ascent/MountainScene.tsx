import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mountain } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';
import { Ridges } from './Ridges';
import { HEIGHT, percent, pointAt, stairPath, WIDTH } from './route';

/**
 * Ένα αληθινό βουνό και η σκάλα που έχεις χτίσει πάνω του, από τη θάλασσα ως εκεί που
 * είσαι. Κάθε σκαλί είναι μια μέρα προπόνησης.
 */
export function MountainScene({
  mountain,
  altitudeM,
  altitudes,
  seenM = altitudeM,
  marker,
  children,
  ridgesClass,
  className,
}: {
  mountain: Mountain;
  altitudeM: number;
  /** Το υψόμετρο στο τέλος κάθε μέρας· χωρίς αυτό φαίνεται μόνο το σημείο. */
  altitudes?: readonly number[];
  /** Ό,τι είναι πάνω από αυτό ανεβαίνει μπροστά στον χρήστη. */
  seenM?: number;
  marker?: ReactNode;
  /** Άλλοι στο ίδιο βουνό. */
  children?: ReactNode;
  /** Για τις ράχες μόνο: η σκάλα και το σημείο μένουν ολόκληρα. */
  ridgesClass?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { key, heightM } = mountain;
  const from = Math.min(seenM, altitudeM);
  // Το σημείο ξεκινά από εκεί που ήταν και ανεβαίνει στο επόμενο καρέ.
  const [shownM, setShownM] = useState(from);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShownM(altitudeM));
    return () => cancelAnimationFrame(frame);
  }, [altitudeM]);

  const summit = percent(pointAt(key, 1));
  return (
    <div
      role="img"
      aria-label={t('ascent.sceneLabel', {
        mountain: t(`ascent.mountain.${key}`),
        altitude: formatNumber(altitudeM),
        height: formatNumber(heightM),
      })}
      className={cn('relative', className)}
    >
      <Ridges mountain={mountain} className={ridgesClass} />
      {altitudes && (
        <svg
          aria-hidden
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
        >
          <Stairs d={stairPath(key, heightM, 0, altitudes.filter((m) => m <= from))} />
          {from < altitudeM && (
            <Stairs key={altitudeM} d={stairPath(key, heightM, from, altitudes)} climbing />
          )}
        </svg>
      )}
      <span
        aria-hidden
        style={summit}
        className="absolute -translate-x-1/2 -translate-y-full whitespace-nowrap pb-1.5 text-xs font-semibold"
      >
        {formatNumber(heightM)} m
      </span>
      {children}
      <span
        aria-hidden
        style={percent(pointAt(key, shownM / heightM))}
        className="absolute -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-900 ease-out motion-reduce:transition-none"
      >
        {marker ?? (
          <span className="block h-4.5 w-4.5 rounded-full border-5 border-primary bg-white shadow-md" />
        )}
      </span>
    </div>
  );
}

function Stairs({ d, climbing = false }: { d: string; climbing?: boolean }) {
  const line = {
    d,
    fill: 'none',
    strokeLinejoin: 'round' as const,
    vectorEffect: 'non-scaling-stroke' as const,
    ...(climbing && { pathLength: 1, className: 'animate-climb' }),
  };
  return (
    <>
      <path {...line} stroke="hsl(var(--glass-edge))" strokeWidth="6" />
      <path {...line} stroke="hsl(var(--primary-text))" strokeWidth="3.2" />
    </>
  );
}
