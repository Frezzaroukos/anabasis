import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Card, SectionTitle } from '@/components/ui/Section';
import type { BodyMetric, WeightUnit } from '@/lib/db/types';
import { clearBodyMetric } from '@/lib/db/workoutHelpers';
import { formatDay, formatRecentDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import { formatWeight } from '@/lib/units';
import { MeasurementsSummary } from './BodyMeasurements';

/** Οι τελευταίες μετρήσεις, για διόρθωση ή διαγραφή. */
export function RecentBody({
  entries,
  unit,
  onEdit,
  onMore,
}: {
  entries: readonly BodyMetric[];
  unit: WeightUnit;
  onEdit: (day: string) => void;
  /** Υπάρχουν κι άλλες, παλιότερες. */
  onMore?: () => void;
}) {
  const { t } = useTranslation();
  const [toDelete, setToDelete] = useState<string | null>(null);
  if (entries.length === 0) return null;
  return (
    <Card>
      <SectionTitle className="mb-1">{t('body.recentEntries')}</SectionTitle>
      <ul className="divide-y divide-border/70">
        {entries.map((entry) => {
          const rest = [
            entry.body_fat_pct != null && `${formatNumber(entry.body_fat_pct)}%`,
            entry.steps != null &&
              t('body.stepsCount', { count: entry.steps, number: formatNumber(entry.steps) }),
          ].filter(Boolean);
          return (
            <li key={entry.date} className="flex items-center gap-1 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className="w-22 text-[15px] text-muted-foreground">
                    {formatRecentDay(entry.date)}
                  </span>
                  {entry.weight_kg != null && (
                    <span className="font-semibold tabular-nums">
                      {formatWeight(entry.weight_kg, unit, { granularity: 'body' })}
                    </span>
                  )}
                  {rest.length > 0 && (
                    <span className="text-sm tabular-nums text-muted-foreground">
                      {rest.join(' · ')}
                    </span>
                  )}
                </p>
                <MeasurementsSummary entry={entry} weightUnit={unit} />
              </div>
              <ActionMenu
                name={formatDay(entry.date)}
                className="-mr-2"
                actions={[
                  { label: t('common.edit'), Icon: Pencil, onSelect: () => onEdit(entry.date) },
                  {
                    label: t('common.delete'),
                    Icon: Trash2,
                    destructive: true,
                    onSelect: () => setToDelete(entry.date),
                  },
                ]}
              />
            </li>
          );
        })}
      </ul>
      {onMore && (
        <Button variant="secondary" className="mt-2 w-full" onClick={onMore}>
          {t('body.older')}
        </Button>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        title={t('body.deleteEntryTitle')}
        description={toDelete ? t('body.deleteEntryDesc', { date: formatDay(toDelete) }) : undefined}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (toDelete) void clearBodyMetric(toDelete);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </Card>
  );
}
