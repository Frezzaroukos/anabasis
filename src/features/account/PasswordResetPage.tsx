import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { codeText, errorText } from './errorText';
import { FormError, PasswordField } from './fields';
import { MIN_PASSWORD } from './password';

/** Το token έρχεται στο fragment της διεύθυνσης: δεν φτάνει ποτέ σε logs server. */
function readResetToken(): string {
  const match = /(?:^#|&)reset=([^&]+)/.exec(window.location.hash);
  return match ? decodeURIComponent(match[1]!) : '';
}

export function PasswordResetPage() {
  const { t } = useTranslation();
  const [token] = useState(readResetToken);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < MIN_PASSWORD) return setError(t('errors.weak_password'));
    setBusy(true);
    setError(null);
    try {
      await api.passwordResetConsume(token, password);
      setDone(true);
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const toLogin = (
    <Button asChild size="lg" className="w-full">
      <Link to="/login">{t('login.signIn')}</Link>
    </Button>
  );

  return (
    <div className="mx-auto w-full max-w-sm space-y-6 py-6">
      <h1 className="font-display text-3xl font-semibold leading-tight tracking-tight">
        {t(done ? 'resetPassword.success' : 'resetPassword.title')}
      </h1>
      {done ? (
        <div className="space-y-6" role="status">
          <p className="text-muted-foreground">{t('resetPassword.successHint')}</p>
          {toLogin}
        </div>
      ) : token ? (
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <PasswordField
            label={t('account.newPassword')}
            autoComplete="new-password"
            minLength={MIN_PASSWORD}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <FormError>{error}</FormError>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {t('resetPassword.submit')}
          </Button>
        </form>
      ) : (
        <>
          <FormError>{codeText(t, 'invalid_reset')}</FormError>
          {toLogin}
        </>
      )}
    </div>
  );
}
