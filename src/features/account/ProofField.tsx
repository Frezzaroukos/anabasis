import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { api } from '@/lib/api/client';
import type { Account, Proof } from '@/lib/api/types';
import { errorText } from './errorText';
import { FormError, PasswordField } from './fields';
import { useCountdown } from './useCountdown';

/**
 * «Δείξε ότι είσαι εσύ», πριν από ό,τι δεν γυρίζει πίσω: ο κωδικός πρόσβασης, ή ένας κωδικός
 * στο email για όποιον δεν έχει ή τον ξέχασε. Ένα ανοιχτό κινητό δεν φτάνει.
 */
export function ProofField({
  account,
  onChange,
}: {
  account: Account;
  onChange: (proof: Proof | null) => void;
}) {
  const { t } = useTranslation();
  const [byCode, setByCode] = useState(!account.password_set);
  const [password, setPassword] = useState('');
  if (byCode) return <EmailedCode email={account.email} onChange={onChange} />;
  return (
    <div>
      <PasswordField
        label={t('account.currentPassword')}
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          onChange({ password: e.target.value });
        }}
      />
      <button
        type="button"
        onClick={() => {
          onChange(null);
          setByCode(true);
        }}
        className="min-h-11 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        {t('account.proof.forgot')}
      </button>
    </div>
  );
}

function EmailedCode({
  email,
  onChange,
}: {
  email: string;
  onChange: (proof: Proof | null) => void;
}) {
  const { t } = useTranslation();
  const [requestId, setRequestId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seconds, restart] = useCountdown();

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const { request_id, resend_in } = await api.confirmStart();
      setRequestId(request_id);
      setCode('');
      onChange(null);
      restart(resend_in);
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };
  const change = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 6);
    setCode(digits);
    onChange(requestId && digits.length === 6 ? { code: digits, request_id: requestId } : null);
  };

  return (
    <div className="space-y-2">
      <Field
        label={t('account.proof.code')}
        hint={t(requestId ? 'account.proof.sent' : 'account.proof.why', { email })}
      >
        <span className="flex gap-2">
          <Input
            value={code}
            onChange={(e) => change(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            className="min-w-0 flex-1 text-center font-mono tracking-[0.2em]"
          />
          <Button
            type="button"
            variant="outline"
            loading={busy}
            disabled={seconds > 0}
            onClick={() => void send()}
            className="shrink-0"
          >
            {seconds > 0
              ? t('account.proof.again', { seconds })
              : t(requestId ? 'account.proof.resend' : 'account.proof.send')}
          </Button>
        </span>
      </Field>
      <FormError>{error}</FormError>
    </div>
  );
}
