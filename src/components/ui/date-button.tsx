import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { localDay } from '@/lib/db/queries';
import { formatDay } from '@/lib/format';

/** Ημερομηνία ως κείμενο. Από πάνω της κάθεται, αόρατο, το πεδίο της ίδιας της συσκευής. */
export function DateButton({
  value,
  max,
  label,
  onChange,
}: {
  value: string;
  max?: string;
  label: string;
  onChange: (day: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <span className="relative inline-flex min-h-9 items-center gap-1 rounded-full font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <span aria-hidden>{value === localDay() ? t('calendar.today') : formatDay(value, 'weekday')}</span>
      <ChevronDown className="h-4 w-4" aria-hidden />
      <input
        type="date"
        value={value}
        max={max}
        aria-label={label}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* μερικοί browsers το επιτρέπουν μόνο στο πρώτο πάτημα */
          }
        }}
        onChange={(e) => {
          const day = e.target.value;
          if (day && (!max || day <= max)) onChange(day);
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </span>
  );
}
