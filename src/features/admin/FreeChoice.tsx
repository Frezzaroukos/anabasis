import { useTranslation } from 'react-i18next';
import { Chip } from '@/components/ui/chip';
import { Field, Input } from '@/components/ui/input';
import type { Offer } from '@/lib/api/types';

export type FreeOffer = Exclude<Offer, { kind: 'discount' }>;

const DAYS = [30, 90, 365];

const inDays = (days: number) => {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return day.toLocaleDateString('sv-SE');
};

/** Για πόσο είναι δωρεάν: μέρες, ως μια ημερομηνία ή ώσπου να το πει ο διαχειριστής. */
export function FreeChoice({
  value,
  onChange,
}: {
  value: FreeOffer | null;
  onChange: (next: FreeOffer) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label={t('codes.howLong')} className="flex flex-wrap gap-2">
        {DAYS.map((days) => (
          <Chip
            key={days}
            role="radio"
            selected={value?.kind === 'days' && value.days === days}
            onClick={() => onChange({ kind: 'days', days })}
          >
            {days === 365 ? t('codes.year') : t('codes.days', { count: days })}
          </Chip>
        ))}
        <Chip
          role="radio"
          selected={value?.kind === 'until'}
          onClick={() => onChange({ kind: 'until', until: inDays(30) })}
        >
          {t('codes.untilDate')}
        </Chip>
        <Chip
          role="radio"
          selected={value?.kind === 'open'}
          onClick={() => onChange({ kind: 'open' })}
        >
          {t('codes.untilStopped')}
        </Chip>
      </div>
      {value?.kind === 'until' && (
        <Field label={t('codes.lastDay')}>
          <Input
            type="date"
            required
            min={inDays(0)}
            value={value.until}
            onChange={(e) => onChange({ kind: 'until', until: e.target.value })}
            className="max-w-48"
          />
        </Field>
      )}
    </div>
  );
}
