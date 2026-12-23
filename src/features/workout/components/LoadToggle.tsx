import { useTranslation } from 'react-i18next';
import { Segmented } from '@/components/ui/segmented';

/** «Σώμα | Με βάρος»: αν το επόμενο σετ ζητά κιλά. */
export function LoadToggle({
  weighted,
  onChange,
}: {
  weighted: boolean;
  onChange: (weighted: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Segmented
      label={t('common.weight')}
      value={weighted ? 'weighted' : 'bodyweight'}
      options={[
        { value: 'bodyweight', label: t('workout.bodyweight') },
        { value: 'weighted', label: t('workout.weighted') },
      ]}
      onChange={(next) => onChange(next === 'weighted')}
    />
  );
}
