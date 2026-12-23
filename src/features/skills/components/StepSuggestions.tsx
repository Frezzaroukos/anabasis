import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/Section';
import { useToast } from '@/components/ui/toast-context';
import { useAppSettings } from '@/hooks/useAppSettings';
import { POINTS, toMeters } from '@/lib/ascent';
import {
  acceptEvidence,
  declineEvidence,
  getStepEvidence,
  undoEvidence,
  type StepEvidence,
} from '@/lib/db/stepEvidence';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import { skillUnit } from '@/lib/skillText';
import { formatWeight } from '@/lib/units';

/**
 * «Τα σετ σου δείχνουν ότι το έχεις κάνει»: μία ερώτηση για κάθε skill. Με `skillId` μόνο
 * για εκείνο, με `workoutId` μόνο για ό,τι έγινε πρώτη φορά σε εκείνη την προπόνηση.
 */
export function StepSuggestions({ skillId, workoutId }: { skillId?: string; workoutId?: string }) {
  const evidence = useLiveQuery(() => getStepEvidence(), [], []);
  return evidence
    .filter((e) => (!skillId || e.skill.id === skillId) && (!workoutId || e.workoutId === workoutId))
    .map((e) => <Suggestion key={e.step.id} evidence={e} />);
}

function Suggestion({ evidence }: { evidence: StepEvidence }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const unit = useAppSettings()?.weight_unit ?? 'kg';
  const { skill, step, steps, exercise, value, addedKg, at } = evidence;

  const accept = async () => {
    await acceptEvidence(evidence);
    showToast({
      message: t('skills.fromSets.done', {
        count: steps.length,
        meters: formatNumber(toMeters(steps.length * POINTS.skillStep)),
      }),
      actionLabel: t('common.undo'),
      onAction: () => void undoEvidence(evidence),
    });
  };

  return (
    <Card>
      <h2 className="font-display text-lg font-bold leading-tight tracking-tight">
        {t('skills.fromSets.title', { skill: skill.name })}
      </h2>
      <p className="mt-1.5 text-[15px]">
        {t('skills.fromSets.text', {
          date: formatDay(at),
          what: `${exercise}${addedKg ? ` +${formatWeight(addedKg, unit)}` : ''}, ${formatNumber(value)} ${skillUnit(step.target_unit)}`,
          step: step.name,
        })}
      </p>
      {steps.length > 1 && (
        <p className="mt-1 text-sm text-muted-foreground">
          {t('skills.fromSets.below', { count: steps.length - 1 })}
        </p>
      )}
      <div className="mt-3.5 flex flex-wrap gap-2">
        <Button onClick={() => void accept()}>{t('skills.fromSets.yes')}</Button>
        <Button variant="ghost" onClick={() => void declineEvidence(evidence)}>
          {t('skills.fromSets.no')}
        </Button>
      </div>
    </Card>
  );
}
