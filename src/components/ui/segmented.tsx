import { useId, type ComponentType } from 'react';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  Icon?: ComponentType<{ className?: string }>;
}

/** Μία επιλογή από λίγες. Πραγματικά radio από κάτω, άρα δουλεύουν και τα βελάκια. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  /** Το ερώτημα, για αναγνώστες οθόνης. */
  label: string;
  value: T | undefined;
  options: readonly SegmentedOption<T>[];
  onChange: (next: T) => void;
  className?: string;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'rounded-full bg-foreground/7 p-1 text-sm font-semibold',
        // Δύο επιλογές έχουν ίδιο πλάτος· περισσότερες παίρνουν όσο θέλει η λέξη τους.
        options.length > 2 ? 'flex' : 'grid auto-cols-fr grid-flow-col',
        className,
      )}
    >
      {options.map(({ value: option, label: text, Icon }) => (
        <label
          key={option}
          className="relative min-w-0 flex-auto cursor-pointer"
        >
          <input
            type="radio"
            name={name}
            checked={option === value}
            onChange={() => onChange(option)}
            className="peer sr-only"
          />
          <span
            className={cn(
              'flex min-h-9 items-center justify-center gap-x-1.5 gap-y-1 rounded-full px-2 text-center leading-tight text-muted-foreground transition-colors hover:text-foreground peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-elevated dark:peer-checked:bg-foreground/18 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background sm:px-3 tap:min-h-11',
              // Σε στενή οθόνη το εικονίδιο ανεβαίνει πάνω από τη λέξη, για να χωρά ολόκληρη.
              Icon && 'flex-col py-1.5 sm:flex-row',
            )}
          >
            {Icon && <Icon className="h-4 w-4 shrink-0" />}
            {text}
          </span>
        </label>
      ))}
    </div>
  );
}
