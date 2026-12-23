import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { SuggestInput } from '@/components/ui/suggest-input';
import { useAppSettings } from '@/hooks/useAppSettings';
import type { SkillStep, SkillTargetType } from '@/lib/db/types';
import type { SkillStepInput } from '@/lib/db/queries';
import { toDisplayWeight, weightFromField } from '@/lib/units';

/** Οι συνηθισμένες μονάδες, και τι είδους στόχος είναι η καθεμία. */
const TYPE_OF_UNIT: Record<string, SkillTargetType> = {
  sec: 'hold',
  reps: 'reps',
  cm: 'distance',
  m: 'distance',
  '°': 'angle',
};

interface StepFormSheetProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: SkillStepInput) => void | Promise<void>;
  /** Το βήμα που διορθώνεις· χωρίς αυτό η φόρμα φτιάχνει καινούριο. */
  initial?: SkillStep;
  /** Μονάδες που χρησιμοποιεί ήδη αυτό το skill, πρώτες στις προτάσεις. */
  unitSuggestions?: string[];
}

export function StepFormSheet({
  open,
  onClose,
  onSubmit,
  initial,
  unitSuggestions = [],
}: StepFormSheetProps) {
  const { t } = useTranslation();
  const weightUnit = useAppSettings()?.weight_unit ?? 'kg';
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [target, setTarget] = useState('');
  const [unit, setUnit] = useState('sec');
  const [weight, setWeight] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const kg = initial?.added_weight_kg;
    setName(initial?.name ?? '');
    setDescription(initial?.description ?? '');
    setTarget(initial ? String(initial.target_value) : '');
    setUnit(initial?.target_unit ?? 'sec');
    setWeight(kg == null ? '' : String(toDisplayWeight(kg, weightUnit)));
    setVideoUrl(initial?.benchmark_video_url ?? '');
  }, [open, initial, weightUnit]);

  const valid = name.trim() !== '' && Number(target) > 0;

  const onSave = async () => {
    if (!valid || busy) return;
    const targetUnit = unit.trim() || 'sec';
    setBusy(true);
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim(),
        target_type:
          targetUnit === initial?.target_unit ? initial.target_type : TYPE_OF_UNIT[targetUnit],
        target_value: Number(target),
        target_unit: targetUnit,
        added_weight_kg:
          Number(weight) > 0
            ? weightFromField(Number(weight), weightUnit, initial?.added_weight_kg)
            : null,
        benchmark_video_url: videoUrl.trim() || null,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={initial ? t('skills.editStep') : t('skills.addStep')}
    >
      <div className="space-y-4 px-4 pb-6">
        <Field label={t('skills.stepNamePlaceholder')}>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('skills.stepDescriptionPlaceholder')}>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('skills.targetValue')}>
            <Input
              type="number"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="font-mono tabular-nums"
            />
          </Field>
          <SuggestInput
            label={t('skills.targetUnit')}
            value={unit}
            onChange={setUnit}
            suggestions={[...new Set([...unitSuggestions, ...Object.keys(TYPE_OF_UNIT)])]}
          />
        </div>
        <Field label={`${t('skills.addedWeight')} (${weightUnit})`}>
          <Input
            type="number"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            className="font-mono tabular-nums"
          />
        </Field>
        <Field label={t('skills.videoUrlPlaceholder')}>
          <Input type="url" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} />
        </Field>

        <div className="flex gap-2 pt-1">
          <Button className="flex-1" disabled={!valid || busy} onClick={() => void onSave()}>
            {t('common.save')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
