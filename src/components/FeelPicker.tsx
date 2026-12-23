import { useTranslation } from 'react-i18next';
import type { SessionFeel } from '@/lib/db/types';
import { cn } from '@/lib/utils';
import { FEELS, FEEL_FACE } from '@/lib/domain/feel';

/** Πώς ένιωσες στην προπόνηση. Δεύτερο πάτημα στο ίδιο πρόσωπο το καθαρίζει. */
export function FeelPicker({
  value,
  onChange,
}: {
  value: SessionFeel | null;
  onChange: (next: SessionFeel | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      {FEELS.map((feel) => {
        const name = t(`workout.feelScale.${feel}`);
        return (
          <button
            key={feel}
            type="button"
            aria-pressed={value === feel}
            aria-label={name}
            title={name}
            onClick={() => onChange(value === feel ? null : feel)}
            className={cn(
              'h-11 min-w-0 flex-1 rounded-md border text-xl transition-colors active:scale-[0.97]',
              'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              value === feel
                ? 'border-primary bg-primary/15'
                : 'border-transparent bg-foreground/5 hover:bg-foreground/10',
            )}
          >
            {FEEL_FACE[feel]}
          </button>
        );
      })}
    </div>
  );
}
