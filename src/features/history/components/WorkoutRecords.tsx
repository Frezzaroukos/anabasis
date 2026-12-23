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

  return (
    <Card className="border border-gold/40">
      <SectionTitle>{t('workout.prs')}</SectionTitle>
      <ul className="space-y-3">
        {groups.map(({ exerciseId, records: broken }) => (
          <li key={exerciseId ?? 'activity'} className="flex gap-2.5">
            <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium leading-snug">
                {(exerciseId && names.get(exerciseId)) || fallbackName}
              </p>
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                {broken.map((record) => (
                  <li key={record.id}>
                    <span className="text-muted-foreground">{t(`history.pr.${record.type}`)}</span>{' '}
                    <span className="whitespace-nowrap font-mono tabular-nums text-gold-strong">
                      {formatPRValue(record, unit)}
                    </span>
                    <PRBodyNote pr={record} unit={unit} />
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
