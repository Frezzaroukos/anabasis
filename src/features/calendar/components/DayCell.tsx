import { forwardRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';

interface DayCellProps {
  day: number;
  /** Ολόκληρη η ημερομηνία, για αναγνώστες οθόνης. */
  label: string;
  trained: boolean;
  /** Πόσα μέτρα έδωσε αυτή η μέρα. */
  meters: number;
  planned: boolean;
  isToday: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
}

/** Μία μέρα του μήνα. Χρώμα = προπονήθηκες, κύκλος = το έχεις προγραμματίσει. */
export const DayCell = forwardRef<HTMLButtonElement, DayCellProps>(function DayCell(
  { day, label, trained, meters, planned, isToday, isSelected, onSelect, onKeyDown },
  ref,
) {
  const { t } = useTranslation();
  const note = [
    trained && t('calendar.dayGain', { meters: formatNumber(meters) }),
    planned && t('calendar.planned'),
  ].filter(Boolean);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onSelect}
      onKeyDown={onKeyDown}
      aria-label={[label, ...note].join(', ')}
      aria-current={isToday ? 'date' : undefined}
      aria-pressed={isSelected}
      className={cn(
        'relative flex min-h-13 flex-col items-center justify-center rounded-md transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card sm:min-h-16',
        isSelected
          ? 'bg-foreground text-background'
          : trained
            ? 'bg-primary/10 hover:bg-primary/16'
            : 'text-muted-foreground hover:bg-foreground/5',
        isToday && !isSelected && 'ring-2 ring-inset ring-primary',
      )}
    >
      <span
        className={cn(
          'text-[15px] leading-tight tabular-nums',
          (trained || isToday) && 'font-bold',
          trained && !isSelected && 'text-foreground',
        )}
      >
        {day}
      </span>
      {trained && meters > 0 && (
        <span
          aria-hidden
          className={cn(
            'text-[11px] font-semibold leading-tight tabular-nums',
            !isSelected && 'text-primary',
          )}
        >
          +{formatNumber(meters)}
        </span>
      )}
      {planned && (
        <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full border-[1.5px] border-current" />
      )}
    </button>
  );
});
