import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { WeightUnit } from '@/lib/db/types';
import { formatWeight } from '@/lib/units';
import { parseQuickSets, type QuickSet } from '../quickLog';

const MARKS: Record<string, string> = { dropset: ' ↓', amrap: ' AMRAP', failure: ' FAIL' };

function describe(set: QuickSet, unit: WeightUnit, isHold: boolean): string {
  const load = set.weightKg != null ? formatWeight(set.weightKg, unit, { withUnit: false }) : 'BW';
  const reps =
    set.reps == null ? (set.setType === 'failure' ? 'fail' : 'max') : isHold ? `${set.reps}s` : set.reps;
  return `${load}×${reps}${MARKS[set.setType ?? ''] ?? ''}`;
}

/**
 * Ολόκληρη η άσκηση σε μία γραμμή, όπως θα τη σημείωνες στο κινητό: «80 5,4,3».
 * Κάτω από το πεδίο φαίνονται παραδείγματα, και μόλις διαβαστεί κάτι, τα σετ του.
 */
export function QuickSetsForm({
  weighted,
  isHold,
  unit,
  onSubmit,
  onCancel,
}: {
  weighted: boolean;
  isHold: boolean;
  unit: WeightUnit;
  onSubmit: (sets: QuickSet[]) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const hintId = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const sets = parseQuickSets(text, weighted, unit);

  const submit = async () => {
    if (busy || sets.length === 0) return;
    setBusy(true);
    try {
      await onSubmit(sets);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <Input
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit();
          if (e.key === 'Escape') onCancel();
        }}
        placeholder={t(
          isHold
            ? 'workout.quickPlaceholderHold'
            : weighted
              ? 'workout.quickPlaceholder'
              : 'workout.quickPlaceholderBw',
        )}
        aria-label={t('workout.quickLog')}
        aria-describedby={hintId}
        enterKeyHint="done"
        autoCapitalize="none"
        autoCorrect="off"
        className="font-mono tabular-nums"
      />
      <p id={hintId} aria-live="polite" className="px-1 text-xs leading-relaxed text-muted-foreground">
        {sets.length > 0 ? (
          <span className="font-mono tabular-nums text-foreground">
            {sets.map((set) => describe(set, unit, isHold)).join(' · ')}
          </span>
        ) : (
          t('workout.quickLogFormatRich')
        )}
      </p>
      <div className="flex gap-2">
        <Button
          className="min-w-0 flex-1"
          disabled={sets.length === 0 || busy}
          onClick={() => void submit()}
        >
          {sets.length > 0 ? t('workout.quickLogAdd', { count: sets.length }) : t('workout.addSet')}
        </Button>
        <Button variant="ghost" className="shrink-0" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}
