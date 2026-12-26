import type { TFunction } from 'i18next';
import type { ShownRecord } from '@/features/ascent/picture/pictures';
import { BUILTIN_PR_TYPES, type PersonalRecord, type WeightUnit } from '@/lib/db/types';
import { recordsByExercise } from '@/lib/domain/prFeed';
import { formatPRValue } from '@/lib/domain/prFormat';

const rank = (record: PersonalRecord) => (BUILTIN_PR_TYPES as readonly string[]).indexOf(record.type);

/** Το ρεκόρ που θα έδειχνε κανείς σε φίλο: πρώτα τα κιλά, μετά οι επαναλήψεις. */
export function shownRecord(
  t: TFunction,
  records: PersonalRecord[],
  exercises: readonly { exerciseId: string; name: string }[],
  unit: WeightUnit,
): ShownRecord | undefined {
  const [best] = recordsByExercise(records, exercises.map((e) => e.exerciseId))
    .flatMap((group) => group.records[0] ?? [])
    .sort((a, b) => rank(a) - rank(b));
  const exercise = exercises.find((e) => e.exerciseId === best?.exercise_id)?.name;
  if (!best || !exercise) return undefined;
  return {
    exercise,
    kind: t(`history.pr.${best.type}`),
    value: formatPRValue(best, unit),
  };
}
