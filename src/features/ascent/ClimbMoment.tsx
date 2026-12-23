import { useTranslation } from 'react-i18next';
import { standing, toMeters } from '@/lib/ascent';
import type { Ascent } from '@/lib/db/ascent';
import { formatNumber } from '@/lib/number';
import { MountainScene } from './MountainScene';
import { altitudesOf } from './route';

/** Μόλις τελείωσε μια προπόνηση: το καινούργιο σκαλί μπαίνει μπροστά στα μάτια σου. */
export function ClimbMoment({ ascent, day }: { ascent: Ascent; day: string }) {
  const { t } = useTranslation();
  const gained = toMeters(ascent.days.find((d) => d.day === day)?.points ?? 0);
  const before = ascent.altitudeM - gained;
  // Αν πέρασες κορυφή σήμερα, αυτή είναι η είδηση και όχι το επόμενο βουνό.
  const reached = standing(ascent.altitudeM).summits.filter((m) => m.heightM > before).at(-1);
  const mountain = reached ?? standing(ascent.altitudeM).mountain;
  const name = t(`ascent.mountain.${mountain.key}`);
  return (
    <section
      role="status"
      className="overflow-hidden rounded-2xl shadow-elevated [background:var(--sky)]"
    >
      <div className="px-5 pt-5">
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
    </section>
  );
}
