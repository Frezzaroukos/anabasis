import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Card, SectionTitle } from '@/components/ui/Section';
import { useToast } from '@/components/ui/toast-context';
import { refreshAccount } from '@/lib/api/auth';
import { api, updateStoredAccount } from '@/lib/api/client';
import type { Account, Proof } from '@/lib/api/types';
import { errorText } from './errorText';
import { FormError, PasswordField } from './fields';
import { MIN_PASSWORD } from './password';
import { ProofField } from './ProofField';

/** Με τι μπαίνεις: email και κωδικός, το καθένα με την αλλαγή του επί τόπου. */
export function SignInCard({ account }: { account: Account }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<'email' | 'password' | null>(null);
  const close = () => setOpen(null);
  return (
    <Card>
      <SectionTitle>{t('account.signIn')}</SectionTitle>
      <div className="divide-y divide-border/70">
        <Row
          label="Email"
          value={account.email}
          action={t('account.change')}
          actionLabel={t('account.changeEmail')}
          open={open === 'email'}
          onOpen={() => setOpen('email')}
        >
          <EmailForm account={account} onDone={close} />
        </Row>
        <Row
          label={t('account.password')}
          value={t(account.password_set ? 'account.passwordOn' : 'account.passwordOff')}
          action={t(account.password_set ? 'account.change' : 'account.add')}
          actionLabel={t(account.password_set ? 'account.changePassword' : 'account.setPassword')}
          open={open === 'password'}
          onOpen={() => setOpen('password')}
        >
          <PasswordForm account={account} onDone={close} />
        </Row>
      </div>
    </Card>
  );
}

function Row({
  label,
  value,
  action,
  actionLabel,
  open,
  onOpen,
  children,
}: {
  label: string;
  value: string;
  action: string;
  actionLabel: string;
  open: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <div className="py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="break-words font-medium">{value}</p>
        </div>
        {!open && (
          <Button size="sm" variant="secondary" aria-label={actionLabel} onClick={onOpen}>
            {action}
          </Button>
        )}
      </div>
      {open && <div className="mt-4">{children}</div>}
    </div>
  );
}

function PasswordForm({ account, onDone }: { account: Account; onDone: () => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [current, setCurrent] = useState('');
  const [proof, setProof] = useState<Proof | null>(null);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (next.length < MIN_PASSWORD) return setError(t('errors.weak_password'));
    if (!account.password_set && !proof) return setError(t('errors.proof_required'));
    setBusy(true);
    setError(null);
    try {
      if (proof) await api.setPassword(next, proof);
      else await api.changePassword(current, next);
      await refreshAccount().catch(() => {});
      showToast({ message: t('account.passwordSaved') });
      onDone();
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      {/* Για τον διαχειριστή κωδικών: σε ποιον λογαριασμό ανήκει ο νέος κωδικός. */}
      <input type="email" autoComplete="username" value={account.email} readOnly hidden />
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
      {!account.password_set && <ProofField account={account} onChange={setProof} />}
      <FormError>{error}</FormError>
      <Buttons busy={busy} label={t('common.save')} onCancel={onDone} />
    </form>
  );
}

/** Δύο βήματα: η νέα διεύθυνση, και ο κωδικός που έφτασε εκεί. */
function EmailForm({ account, onDone }: { account: Account; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [proof, setProof] = useState<Proof | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!proof) return setError(t('errors.proof_required'));
    setBusy(true);
    setError(null);
    try {
      if (sent) {
        updateStoredAccount(await api.changeEmailVerify(email, code, sent));
        showToast({ message: t('account.emailChanged') });
        return onDone();
      }
      const { request_id } = await api.changeEmailStart(email, proof, i18n.resolvedLanguage ?? 'en');
      setSent(request_id);
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  return (
    <form onSubmit={(e) => void run(e)} className="space-y-4">
      {sent ? (
        <Field label={t('account.emailCode')} hint={t('account.emailCodeHint', { email })}>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            maxLength={7}
            className="text-center font-mono text-xl tracking-[0.3em]"
          />
        </Field>
      ) : (
        <>
          <Field label={t('account.newEmail')}>
            <Input
              type="email"
              autoComplete="email"
              autoFocus
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <ProofField account={account} onChange={setProof} />
        </>
      )}
      <FormError>{error}</FormError>
      <Buttons
        busy={busy}
        label={t(sent ? 'account.confirmChange' : 'account.sendCode')}
        onCancel={onDone}
      />
    </form>
  );
}

function Buttons({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      <Button type="submit" loading={busy}>
        {label}
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel}>
        {t('common.cancel')}
      </Button>
    </div>
  );
}
