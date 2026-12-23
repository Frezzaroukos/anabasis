import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import type { WeightUnit } from '@/lib/db/types';
import { Input } from '@/components/ui/input';
import { stepDisplayWeight } from './weightEntry';

const STEP =
  'grid h-12 w-12 shrink-0 place-items-center rounded-full bg-foreground/7 transition hover:bg-foreground/12 active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

/** Πεδίο βάρους με − και + στο βήμα της ζυγαριάς. */
export function WeightStepper({
  value,
  unit,
  labelledBy,
  onChange,
}: {
  value: string;
  unit: WeightUnit;
  labelledBy: string;
  onChange: (next: string) => void;
}) {
  const { t } = useTranslation();
  const nudge = (direction: -1 | 1) => onChange(stepDisplayWeight(value, direction, unit));

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        aria-label={t('body.decreaseWeight')}
        onClick={() => nudge(-1)}
        className={STEP}
      >
        <Minus className="h-5 w-5" aria-hidden />
      </button>
      <span className="relative min-w-0 flex-1">
        <Input
          type="number"
          inputMode="decimal"
          aria-labelledby={labelledBy}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-14 rounded-xl px-10 text-center font-display text-2xl font-bold tap:text-2xl"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[15px] text-muted-foreground"
        >
          {unit}
        </span>
      </span>
      <button
        type="button"
        aria-label={t('body.increaseWeight')}
        onClick={() => nudge(1)}
        className={STEP}
      >
        <Plus className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}
