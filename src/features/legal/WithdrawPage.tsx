import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { errorText } from '@/features/account/errorText';
import { FormError } from '@/features/account/fields';
import { api } from '@/lib/api/client';
import { useAccount } from '@/lib/api/session';
import type { Purchase, WithdrawalReceipt } from '@/lib/api/types';
import { downloadText } from '@/lib/download';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const PURCHASES: Purchase[] = ['monthly', 'yearly', 'lifetime'];

/**
 * Ηλεκτρονική υπαναχώρηση (Ν. 2251/1994, άρθρο 3ζα): ανοιχτή και χωρίς σύνδεση,
 * με όνομα, αγορά, email, ξεχωριστή επιβεβαίωση και βεβαίωση παραλαβής.
 */
export function WithdrawPage() {
  const { t, i18n } = useTranslation();
  const account = useAccount();
  const [name, setName] = useState('');
  const [email, setEmail] = useState(account?.email ?? '');
  const [plan, setPlan] = useState<Purchase>(
    account?.access?.level === 'lifetime' ? 'lifetime' : (account?.subscription?.plan ?? 'yearly'),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<WithdrawalReceipt | null>(null);

  if (receipt) return <Receipt receipt={receipt} />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setReceipt(await api.withdraw({ name, email, plan, lang: i18n.resolvedLanguage ?? 'en' }));
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <header className="space-y-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight">{t('withdraw.title')}</h1>
        <p className="text-muted-foreground">{t('withdraw.lead')}</p>
      </header>

      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        <Field label={t('withdraw.name')}>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            maxLength={100}
            required
          />
        </Field>
        <Field label={t('withdraw.email')}>
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('withdraw.purchase')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {PURCHASES.map((id) => (
              <label
                key={id}
                className={cn(
                  'flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-4 ring-1 focus-within:ring-2 focus-within:ring-ring',
                  plan === id ? 'bg-primary/5 ring-primary' : 'bg-card ring-border',
                )}
              >
                <input
                  type="radio"
                  name="purchase"
                  checked={plan === id}
                  onChange={() => setPlan(id)}
                  className="h-4 w-4 accent-primary"
                />
                {t(`withdraw.${id}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <FormError>{error}</FormError>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {t('withdraw.confirm')}
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">
        <Trans
          i18nKey="withdraw.cancelInstead"
          components={{
            account: (
              <Link
                to="/settings/account"
                className="underline underline-offset-2 hover:text-foreground"
              />
            ),
          }}
        />
      </p>
    </div>
  );
}

function Receipt({ receipt }: { receipt: WithdrawalReceipt }) {
  const { t, i18n } = useTranslation();
  const details = [
    [t('withdraw.reference'), receipt.id],
    [t('withdraw.name'), receipt.name],
    [t('withdraw.email'), receipt.email],
    [t('withdraw.purchase'), t(`withdraw.${receipt.plan}`)],
    [
      t('withdraw.submitted'),
      new Date(receipt.created_at).toLocaleString(i18n.resolvedLanguage, {
        dateStyle: 'long',
        timeStyle: 'long',
      }),
    ],
  ] as const;

  const outcome = [t('withdraw.doneBody'), ...(receipt.subscription_stopped ? [t('withdraw.stopped')] : [])];

  const save = () => {
    const lines = details.map(([label, value]) => `${label}: ${value}`);
    const text = ['Anabasis', t('withdraw.doneTitle'), '', ...lines, '', ...outcome];
    const name = `anabasis-${receipt.id}.txt`;
    void downloadText(`${text.join('\n')}\n`, name, 'text/plain;charset=utf-8');
  };

  return (
    <div className="mx-auto max-w-xl space-y-6" role="status">
      <header className="space-y-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          {t('withdraw.doneTitle')}
        </h1>
        <p className="text-muted-foreground">{outcome.join(' ')}</p>
      </header>
      <dl className="divide-y divide-border rounded-xl bg-card px-5 text-sm shadow-elevated">
        {details.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        {receipt.emailed ? t('withdraw.emailed', { email: receipt.email }) : t('withdraw.notEmailed')}
      </p>
      <Button variant="outline" onClick={save}>
        <Download className="h-4 w-4" aria-hidden />
        {t('withdraw.download')}
      </Button>
    </div>
  );
}
