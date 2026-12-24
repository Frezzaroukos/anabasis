import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/ui/dialog';
import { answerBodyConsent, useBodyQuestion } from './bodyConsent';

/** Μία θέση για την ερώτηση, όποια οθόνη κι αν πάει να γράψει βάρος. */
export function BodyConsentDialog() {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      open={useBodyQuestion()}
      title={t('bodyConsent.title')}
      description={t('bodyConsent.why')}
      confirmLabel={t('bodyConsent.yes')}
      cancelLabel={t('bodyConsent.no')}
      onConfirm={() => void answerBodyConsent(true)}
      onCancel={() => void answerBodyConsent(false)}
    />
  );
}
