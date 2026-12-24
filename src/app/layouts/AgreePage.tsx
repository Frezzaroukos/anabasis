import { useState, type FormEvent } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { errorText } from '@/features/account/errorText';
import { agreeToTerms } from '@/lib/api/auth';

const link = 'underline underline-offset-2';

/** Μία φορά ανά λογαριασμό, πριν ανοίξει η εφαρμογή. Το πότε συμφώνησε το κρατά ο server. */
export function AgreePage() {
  const { t } = useTranslation();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!agreed) {
      setError(t('agree.needed'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await agreeToTerms(); // Με την απάντηση αλλάζει μόνη της η σελίδα.
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <form noValidate className="mx-auto max-w-xl space-y-5" onSubmit={(e) => void submit(e)}>
      <h1 className="font-display text-[1.9rem] font-bold leading-tight tracking-tight sm:text-4xl">
        {t('agree.title')}
      </h1>
      <p className="text-muted-foreground">
        <Trans
          i18nKey="agree.safety"
          components={{ safety: <Link to="/legal/safety" className={link} /> }}
        />
      </p>
      <div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
          <input
            type="checkbox"
            required
            checked={agreed}
            aria-describedby={error ? 'agree-error' : undefined}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
          />
          <span>
            <Trans
              i18nKey="agree.check"
              components={{ terms: <Link to="/legal/terms" className={link} /> }}
            />
          </span>
        </label>
        <p className="pl-8 text-sm text-muted-foreground">
          <Trans
            i18nKey="agree.privacy"
            components={{ privacy: <Link to="/legal/privacy" className={link} /> }}
          />
        </p>
      </div>
      {error && (
        <p id="agree-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" loading={busy}>
          {t('agree.go')}
        </Button>
        <Button asChild variant="ghost" size="lg">
          <Link to="/settings/account">{t('agree.account')}</Link>
        </Button>
      </div>
    </form>
  );
}
