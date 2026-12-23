import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { PRBodyNote } from '@/components/PRBodyNote';
import { Card, SectionTitle } from '@/components/ui/Section';
import { recordsByExercise } from '@/lib/domain/prFeed';
import { formatPRValue } from '@/lib/domain/prFormat';
import type { PersonalRecord, WeightUnit } from '@/lib/db/types';

/** Τα ρεκόρ που έπεσαν μέσα σε μία προπόνηση. Τίποτα όταν δεν έπεσε κανένα. */
export function WorkoutRecords({
  records,
  exercises,
  fallbackName,
  unit,
}: {
  records: PersonalRecord[];
  exercises: readonly { exerciseId: string; name: string }[];
  /** Για ρεκόρ δραστηριότητας (π.χ. απόσταση), που δεν ανήκουν σε άσκηση. */
  fallbackName: string;
  unit: WeightUnit;
}) {
  const { t } = useTranslation();
  const names = new Map(exercises.map((e) => [e.exerciseId, e.name]));
  const groups = recordsByExercise(records, [...names.keys()]);
  if (groups.length === 0) return null;

  const line = (record: PersonalRecord) => (
    <>
      <span className="text-muted-foreground">{t(`history.pr.${record.type}`)}</span>{' '}
      <span className="whitespace-nowrap font-semibold tabular-nums text-gold-strong">
        {formatPRValue(record, unit)}
      </span>
      <PRBodyNote pr={record} unit={unit} />
    </>
  );

  return (
    <Card>
      <SectionTitle>{t('workout.recordsTitle')}</SectionTitle>
      <ul className="divide-y divide-border/70">
        {groups.map(({ exerciseId, records: broken }) => (
          <li key={exerciseId ?? 'activity'} className="flex gap-3 py-3 first:pt-0 last:pb-0">
            <Trophy className="mt-0.5 h-5 w-5 shrink-0 text-gold" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold leading-snug">
                {(exerciseId && names.get(exerciseId)) || fallbackName}
              </p>
              <p className="text-sm">{line(broken[0]!)}</p>
              {broken.length > 1 && (
                <details className="text-sm">
                  <summary className="inline-flex min-h-8 cursor-pointer items-center text-muted-foreground underline-offset-4 hover:underline tap:min-h-11">
                    {t('workout.moreRecords', { count: broken.length - 1 })}
                  </summary>
                  <ul className="space-y-1 pb-1">
                    {broken.slice(1).map((record) => (
                      <li key={record.id}>{line(record)}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
