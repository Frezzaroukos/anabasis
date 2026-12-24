import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { deleteAccount, logout, UnsyncedChangesError } from '@/lib/api/auth';
import type { Account, Proof } from '@/lib/api/types';
import { downloadMyData } from '@/lib/download';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Card } from '@/components/ui/Section';
import { errorText } from './errorText';
import { FormError } from './fields';
import { ProofField } from './ProofField';

/** Αποσύνδεση και διαγραφή: και τα δύο αδειάζουν τη συσκευή. */
export function LeaveCard({ account }: { account: Account }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<'logout' | 'delete' | null>(null);
  const [unsynced, setUnsynced] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [proof, setProof] = useState<Proof | null>(null);
  const [error, setError] = useState<string | null>(null);

  const leave = async (force: boolean) => {
    if (busy) return;
    setBusy('logout');
    setError(null);
    try {
      await logout({ force });
    } catch (err) {
      if (err instanceof UnsyncedChangesError) setUnsynced(err.pending);
      else setError(errorText(t, err));
      setBusy(null);
    }
  };

  const confirmed = confirmation.trim().toLowerCase() === account.email.toLowerCase();
  const remove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !confirmed) return;
    if (!proof) return setError(t('errors.proof_required'));
    setBusy('delete');
    setError(null);
    try {
      await deleteAccount(confirmation.trim(), proof);
    } catch (err) {
      setError(errorText(t, err));
      setBusy(null);
    }
  };

  const download = (
    <Button type="button" variant="outline" onClick={() => void downloadMyData()}>
      <Download className="h-4 w-4" aria-hidden />
      {t('plans.download')}
    </Button>
  );

  return (
    <Card className="space-y-4">
      {unsynced > 0 ? (
        <div className="space-y-3" role="alert">
          <p className="text-sm text-destructive">
            {t('account.logoutUnsynced', { count: unsynced })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setUnsynced(0)}>{t('common.cancel')}</Button>
            {download}
            <Button
              variant="destructive"
              loading={busy === 'logout'}
              onClick={() => void leave(true)}
            >
              {t('account.logoutAnyway')}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" loading={busy === 'logout'} onClick={() => void leave(false)}>
          {t('account.logout')}
        </Button>
      )}

      {deleting ? (
        <form
          onSubmit={(e) => void remove(e)}
          className="max-w-sm space-y-4 border-t border-border pt-4"
        >
          <p className="text-sm text-muted-foreground">
            {t(
              account.subscription ? 'account.deleteWarningSubscribed' : 'account.deleteWarning',
            )}
          </p>
          <Field label={t('account.confirmEmail')}>
            <Input
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              required
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
            />
          </Field>
          <ProofField account={account} onChange={setProof} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="destructive"
              loading={busy === 'delete'}
              disabled={!confirmed}
            >
              {t('account.deleteForever')}
            </Button>
            {download}
            <Button type="button" variant="ghost" onClick={() => setDeleting(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <button
            type="button"
            onClick={() => setDeleting(true)}
            className="min-h-11 text-sm text-muted-foreground underline underline-offset-2 hover:text-destructive"
          >
            {t('account.deleteAccount')}
          </button>
        </div>
      )}
      <FormError>{error}</FormError>
    </Card>
  );
}
