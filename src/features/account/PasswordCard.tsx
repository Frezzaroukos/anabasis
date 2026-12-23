import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api/client';
import { refreshAccount } from '@/lib/api/auth';
import type { Account } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Card, SectionTitle } from '@/components/ui/Section';
import { errorText } from './errorText';
import { FormError, PasswordField } from './fields';
import { MIN_PASSWORD } from './password';

export function PasswordCard({ account }: { account: Account }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (next.length < MIN_PASSWORD) return setError(t('errors.weak_password'));
    setBusy(true);
    setError(null);
    try {
      if (account.password_set) await api.changePassword(current, next);
      else await api.setPassword(next);
      await refreshAccount().catch(() => {});
      setCurrent('');
      setNext('');
      setOpen(false);
      setDone(true);
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <SectionTitle>{t('account.password')}</SectionTitle>
      <p className="text-sm text-muted-foreground" role={done ? 'status' : undefined}>
        {t(done ? 'account.passwordSaved' : account.password_set ? 'account.passwordOn' : 'account.passwordOff')}
      </p>
      {open ? (
        <form onSubmit={(e) => void submit(e)} className="mt-4 max-w-sm space-y-4">
          {/* Για τον διαχειριστή κωδικών: σε ποιον λογαριασμό ανήκει ο νέος κωδικός. */}
          <input
            type="email"
            autoComplete="username"
            value={account.email}
            readOnly
            hidden
          />
          {account.password_set && (
            <PasswordField
              label={t('account.currentPassword')}
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          )}
          <PasswordField
            label={t('account.newPassword')}
            autoComplete="new-password"
            minLength={MIN_PASSWORD}
            required
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <FormError>{error}</FormError>
          <div className="flex gap-2">
            <Button type="submit" loading={busy}>
              {t('common.save')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="outline" className="mt-4" onClick={() => setOpen(true)}>
          {t(account.password_set ? 'account.changePassword' : 'account.setPassword')}
        </Button>
      )}
    </Card>
  );
}
