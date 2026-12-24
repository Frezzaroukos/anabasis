import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { errorText } from '@/features/account/errorText';
import { refreshAccount } from '@/lib/api/auth';
import { downloadMyData } from '@/lib/download';

/** Η συσκευή έχει καιρό να μιλήσει με τον server και δεν ξέρει αν ισχύει ακόμα το πλάνο. */
export function ContactPage() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      await refreshAccount(); // Με την απάντηση αλλάζει μόνη της η σελίδα.
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <h1 className="font-display text-[1.9rem] font-bold leading-tight tracking-tight sm:text-4xl">
        {t('plans.contact.title')}
      </h1>
      <p className="text-muted-foreground">{t('plans.contact.body')}</p>
      <div className="flex flex-wrap gap-3">
        <Button loading={busy} onClick={() => void retry()}>
          {t('common.retry')}
        </Button>
        <Button variant="secondary" onClick={() => void downloadMyData()}>
          <Download className="h-4 w-4" aria-hidden />
          {t('plans.download')}
        </Button>
      </div>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
