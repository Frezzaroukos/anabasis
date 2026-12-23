import { useTranslation } from 'react-i18next';
import { MOUNTAINS } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';
import { Ridges } from './MountainScene';

/** Οι οκτώ κορυφές. Όσες έφτασε κάποιος έχουν φως, οι υπόλοιπες περιμένουν. */
export function Summits({ altitudeM }: { altitudeM: number }) {
  const { t } = useTranslation();
  return (
    <ul className="grid grid-cols-4 gap-x-2.5 gap-y-3.5">
      {MOUNTAINS.map((mountain) => {
        const reached = altitudeM >= mountain.heightM;
        const name = t(`ascent.mountain.${mountain.key}`);
        return (
          <li key={mountain.key} className="min-w-0 text-center">
            <div
              role="img"
              aria-label={t(reached ? 'ascent.reached' : 'ascent.notReached', { mountain: name })}
              className={cn(
                'relative h-16 overflow-hidden rounded-lg [background:var(--sky)]',
                !reached && 'opacity-35 grayscale',
              )}
            >
              <Ridges mountain={mountain} />
            </div>
            <p className={cn(
                '-mx-1 mt-1.5 break-words text-xs font-semibold leading-tight tracking-tight',
                !reached && 'text-muted-foreground',
              )}>
              {name}
            </p>
            <p className="text-xs text-muted-foreground">{formatNumber(mountain.heightM)} m</p>
          </li>
        );
      })}
    </ul>
  );
}
