import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { CHART_RANGE_KEYS, CHART_RANGE_LABEL_KEY, type ChartRangeKey } from './timeRange';

/** Κοινός επιλογέας χρονικού εύρους (1M/3M/6M/1Y/All) — βλ. ./timeRange.ts. */
export function TimeRangeSelector({
  value,
  onChange,
  className,
}: {
  value: ChartRangeKey;
  onChange: (key: ChartRangeKey) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn('flex gap-1', className)} role="group" aria-label={t('progress.rangeLabel')}>
      {CHART_RANGE_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={value === key}
          className={cn(
            'rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors tap:min-h-11 tap:min-w-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            value === key
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:bg-foreground/7 hover:text-foreground',
          )}
        >
          {t(CHART_RANGE_LABEL_KEY[key])}
        </button>
      ))}
    </div>
  );
}
