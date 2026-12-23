import type { TFunction } from 'i18next';
import type { PersonalRecord, WeightUnit } from '@/lib/db/types';
import { formatNumber } from '@/lib/number';
import { formatWeight } from '@/lib/units';

/**
 * Το καλύτερο σε μια άσκηση, με το μέτρο που της ταιριάζει: κιλά όπου υπάρχουν, αλλιώς
 * δευτερόλεπτα, αλλιώς επαναλήψεις. Στις ασκήσεις σώματος τα κιλά είναι όσα πρόσθεσες.
 */
export function bestOf(
  records: readonly PersonalRecord[],
  isBodyweight: boolean,
  unit: WeightUnit,
  t: TFunction,
): string | null {
  const max = (type: PersonalRecord['type']) =>
    Math.max(0, ...records.filter((r) => r.type === type).map((r) => r.value));
  const weight = max('max_weight');
  if (weight > 0) return `${isBodyweight ? '+' : ''}${formatWeight(weight, unit)}`;
  const hold = max('max_hold');
  if (hold > 0) return `${formatNumber(hold)} ${t('common.sec')}`;
  const reps = max('max_reps');
  return reps > 0 ? `${formatNumber(reps)} ${t('common.reps')}` : null;
}
