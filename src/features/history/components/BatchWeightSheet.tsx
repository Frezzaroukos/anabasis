import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { adjustedWeight, adjustExerciseSetWeights, type WeightChange } from '@/lib/db/queries';
import type { SetEntry, WeightUnit } from '@/lib/db/types';
import { isWorkingSet } from '@/lib/domain/setFilters';
import { formatWeight, parseWeightToKg } from '@/lib/units';

type Mode = 'add' | 'subtract' | 'set';

function toChange(mode: Mode, kg: number): WeightChange {
  if (mode === 'set') return { absoluteKg: kg };
  return { deltaKg: mode === 'add' ? kg : -kg };
}

/**
 * Διόρθωση βάρους σε όλα τα σετ εργασίας μιας άσκησης μαζί («ήταν 20, όχι 25»).
 * Η αφαίρεση είναι δική της επιλογή και όχι αρνητικός αριθμός, γιατί το
 * αριθμητικό πληκτρολόγιο των κινητών δεν έχει «−».
 */
export function BatchWeightSheet({
  open,
  onClose,
  workoutId,
  exerciseId,
  exerciseName,
  sets,
  unit,
  onApplied,
}: {
  open: boolean;
  onClose: () => void;
  workoutId: string;
  exerciseId: string;
  exerciseName: string;
  sets: SetEntry[];
  unit: WeightUnit;
  onApplied: (count: number) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('add');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const amount = value.trim() === '' ? null : Number(value);
  const change =
    amount != null && Number.isFinite(amount) ? toChange(mode, parseWeightToKg(amount, unit)) : null;
  const weights = sets.filter(isWorkingSet).flatMap((s) => (s.weight_kg == null ? [] : s.weight_kg));
  const list = (kgs: number[]) =>
    [...new Set(kgs)].map((kg) => formatWeight(kg, unit, { withUnit: false })).join(', ');

  const apply = async () => {
    if (!change || busy) return;
    setBusy(true);
    try {
      const { updated } = await adjustExerciseSetWeights(workoutId, exerciseId, change);
      onApplied(updated);
      setValue('');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={t('history.batchWeightTitle')}>
      <div className="space-y-4 px-4 pb-6">
        <p className="text-sm text-muted-foreground">
          {t('history.batchWeightDesc', { name: exerciseName })}
        </p>
        <Segmented
          label={t('history.batchWeightTitle')}
          value={mode}
          options={[
            { value: 'add', label: t('history.batchWeightAdd') },
            { value: 'subtract', label: t('history.batchWeightSubtract') },
            { value: 'set', label: t('history.batchWeightAbsolute') },
          ]}
          onChange={setMode}
        />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">
            {t('common.weight')} ({t(`common.${unit}`)})
          </span>
          <Input
            type="number"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="font-mono tabular-nums"
          />
        </label>
        <p className="font-mono text-sm tabular-nums" aria-live="polite">
          {list(weights)}
          {change && ` → ${list(weights.map((kg) => adjustedWeight(kg, change)))}`} {unit}
        </p>
        <Button className="w-full" disabled={!change || busy} onClick={() => void apply()}>
          {t('history.batchWeightApply')}
        </Button>
      </div>
    </BottomSheet>
  );
}
