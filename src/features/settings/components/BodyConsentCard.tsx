import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Card, SectionTitle } from '@/components/ui/Section';
import { useAppSettings } from '@/hooks/useAppSettings';
import { forgetBody } from '@/lib/db/wipe';
import { formatDay } from '@/lib/format';

/** Αν κρατάμε βάρος και μετρήσεις, από πότε, και πώς σταματά. */
export function BodyConsentCard() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!settings) return null;
  const since = settings.body_consent_at;

  const stop = async () => {
    setAsking(false);
    setBusy(true);
    try {
      await forgetBody();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <SectionTitle>{t('bodyConsent.title')}</SectionTitle>
      <p className="-mt-2 text-sm text-muted-foreground">
        {since ? t('bodyConsent.since', { date: formatDay(since) }) : t('bodyConsent.never')}
      </p>
      {since && (
        <Button variant="outline" className="mt-4" loading={busy} onClick={() => setAsking(true)}>
          {t('bodyConsent.stop')}
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        destructive
        title={t('bodyConsent.stopTitle')}
        description={t('bodyConsent.stopWhy')}
        confirmLabel={t('bodyConsent.stop')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void stop()}
        onCancel={() => setAsking(false)}
      />
    </Card>
  );
}
