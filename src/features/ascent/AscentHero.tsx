import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { standing } from '@/lib/ascent';
import type { Ascent } from '@/lib/db/ascent';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';
import { MountainScene } from './MountainScene';
import { altitudesOf } from './route';
import { useSeenAltitude } from './useAscent';

/**
 * Πόσο ψηλά είσαι και το βουνό που ανεβαίνεις, από άκρη σε άκρη. Ο ουρανός πίσω του
 * είναι του κελύφους (`AppShell`). Τα παιδιά κάθονται πάνω στους πρόποδες.
 */
export function AscentHero({
  ascent,
  top,
  aside,
  marker,
  children,
}: {
  ascent: Ascent | undefined;
  /** Η γραμμή πάνω από το υψόμετρο. */
  top?: ReactNode;
  aside?: ReactNode;
  marker?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const seen = useSeenAltitude(ascent?.altitudeM);
  const altitudeM = ascent?.altitudeM ?? seen;
  const { mountain, remainingM } = standing(altitudeM ?? 0);
  const name = t(`ascent.mountain.${mountain.key}`);

  return (
    <section>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">{top}</div>
        {aside}
      </div>
      <p
        className={cn(
          'mt-0.5 font-display text-[4rem] font-bold leading-none tracking-[-0.03em] md:text-[5rem]',
          altitudeM === null && 'invisible',
        )}
      >
        {formatNumber(altitudeM ?? 0)} m
      </p>
      <p className={cn('mt-1.5 text-[15px] text-foreground/85', altitudeM === null && 'invisible')}>
        {remainingM > 0
          ? t('ascent.toSummit', { mountain: name, meters: formatNumber(remainingM) })
          : t('ascent.above', { mountain: name })}
      </p>
      <div className="-mx-5 -mt-1 [mask-image:linear-gradient(#000_58%,transparent_97%)] md:-mx-8 md:-mt-16">
        <MountainScene
          key={mountain.key}
          mountain={mountain}
          altitudeM={altitudeM ?? 0}
          seenM={seen ?? undefined}
          altitudes={ascent && altitudesOf(ascent.points, ascent.days)}
          marker={marker}
          // Σε μεγάλη οθόνη η σκηνή δεν φτάνει στις άκρες του παραθύρου: σβήνει πριν από αυτές.
          ridgesClass="md:[mask-image:linear-gradient(90deg,transparent,#000_9%,#000_91%,transparent)]"
          className="h-[17rem] md:h-[22rem]"
        />
      </div>
      {children && <div className="relative -mx-1.5 -mt-19 md:mx-0 md:-mt-28">{children}</div>}
    </section>
  );
}
