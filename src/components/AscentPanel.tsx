import { useTranslation } from 'react-i18next';
import { MountainScene } from '@/features/ascent/MountainScene';
import { EXAMPLE_ALTITUDES, EXAMPLE_MOUNTAIN } from '@/features/ascent/example';

/** Δίπλα στη φόρμα, σε φαρδιές οθόνες: ο Ψηλορείτης όπως φαίνεται από το Ρέθυμνο. */
export function AscentPanel() {
  const { t } = useTranslation();
  return (
    <aside className="relative hidden flex-col justify-between overflow-hidden [background:var(--sky)] lg:flex">
      <div className="max-w-xl px-14 pt-[12vh]">
        <p className="text-balance font-display text-5xl font-bold leading-[1.05] tracking-tight xl:text-6xl">
          {t('login.panelTitle')}
        </p>
        <p className="mt-4 text-pretty text-xl leading-snug text-foreground/85">{t('login.panelText')}</p>
      </div>
      <MountainScene
        mountain={EXAMPLE_MOUNTAIN}
        altitudeM={EXAMPLE_ALTITUDES.at(-1)!}
        altitudes={EXAMPLE_ALTITUDES}
        className="h-[58vh]"
      />
    </aside>
  );
}
