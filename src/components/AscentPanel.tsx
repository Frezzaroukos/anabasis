import { useTranslation } from 'react-i18next';
import { LeverFigure, type LeverPose } from './LeverFigure';
import { cn } from '@/lib/utils';

/** Τα σκαλιά και οι στόχοι της ενσωματωμένης σκάλας «Front Lever» (lib/db/seeds). */
const RUNGS: { pose: LeverPose; seconds: number }[] = [
  { pose: 'full', seconds: 5 },
  { pose: 'straddle', seconds: 5 },
  { pose: 'singleLeg', seconds: 8 },
  { pose: 'advancedTuck', seconds: 10 },
  { pose: 'tuck', seconds: 10 },
];

/** Δίπλα στη φόρμα, σε φαρδιές οθόνες: μια σκάλα δεξιότητας από κάτω προς τα πάνω. */
export function AscentPanel() {
  const { t } = useTranslation();
  return (
    <aside className="relative hidden overflow-hidden bg-[#17102b] text-white lg:block">
      <ol className="absolute inset-0 flex flex-col justify-evenly px-[12%] py-10">
        {RUNGS.map(({ pose, seconds }, i) => (
          <li
            key={pose}
            className="flex items-center gap-[7%]"
            style={{ marginLeft: `${(RUNGS.length - 1 - i) * 8}%` }}
          >
            <LeverFigure
              pose={pose}
              className={cn('h-auto w-44 shrink-0 xl:w-52', i === 0 ? 'text-[#ffb27a]' : 'text-[#b99bff]')}
            />
            <p className="leading-tight">
              <span className="block font-display text-xl font-semibold">
                {t(`ladder.${pose}`)}
              </span>
              <span className="font-mono text-sm text-white/60">
                {t('ladder.hold', { count: seconds })}
              </span>
            </p>
          </li>
        ))}
      </ol>
    </aside>
  );
}
