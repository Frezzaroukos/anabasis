import { useTranslation } from 'react-i18next';
import { ImagePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { standing, toMeters } from '@/lib/ascent';
import type { Ascent } from '@/lib/db/ascent';
import { formatNumber } from '@/lib/number';
import { MountainScene } from './MountainScene';
import { altitudesOf } from './route';

/** Μόλις τελείωσε μια προπόνηση: το καινούργιο σκαλί μπαίνει μπροστά στα μάτια σου. */
export function ClimbMoment({
  ascent,
  day,
  onPicture,
}: {
  ascent: Ascent;
  day: string;
  onPicture: () => void;
}) {
  const { t } = useTranslation();
  const gained = toMeters(ascent.days.find((d) => d.day === day)?.points ?? 0);
  const before = ascent.altitudeM - gained;
  // Αν πέρασες κορυφή σήμερα, αυτή είναι η είδηση και όχι το επόμενο βουνό.
  const reached = standing(ascent.altitudeM).summits.filter((m) => m.heightM > before).at(-1);
  const mountain = reached ?? standing(ascent.altitudeM).mountain;
  const name = t(`ascent.mountain.${mountain.key}`);
  return (
    <section className="relative overflow-hidden rounded-2xl shadow-elevated [background:var(--sky)]">
      <div role="status" className="px-5 pt-5">
        <p className="font-display text-[3.2rem] font-bold leading-none tracking-tight">
          +{formatNumber(gained)} m
        </p>
        <p className="mt-1.5 text-[17px] font-medium">
          {reached
            ? t('ascent.summitReached', { mountain: name })
            : t('ascent.nowAt', { altitude: formatNumber(ascent.altitudeM), mountain: name })}
        </p>
      </div>
      <MountainScene
        mountain={mountain}
        altitudeM={Math.min(ascent.altitudeM, mountain.heightM)}
        seenM={before}
        altitudes={altitudesOf(ascent.points, ascent.days).map((m) => Math.min(m, mountain.heightM))}
        className="-mt-6 h-60"
      />
      {/* Πάνω στην μπροστινή ράχη, κάτω δεξιά: η σκάλα ξεκινά από αριστερά. */}
      <Button size="sm" className="absolute bottom-3.5 right-3.5 shadow-elevated" onClick={onPicture}>
        <ImagePlus className="h-4 w-4" aria-hidden />
        {t('picture.make')}
      </Button>
    </section>
  );
}
