import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { redeemCode } from '@/lib/api/auth';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { errorText } from './errorText';
import { FormError } from './fields';
import { discountText } from './offerText';

export function GiftCode() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { discount, access } = await redeemCode(code.trim());
      setDone(
        discount
          ? discountText(t, discount)
          : t(access?.level === 'open' ? 'gift.counted' : 'gift.done'),
      );
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p className="text-sm font-medium text-primary" role="status">
        {done}
      </p>
    );
  }
  if (!open) {
    return (
      <Button variant="ghost" className="-ml-4 text-muted-foreground" onClick={() => setOpen(true)}>
        {t('gift.open')}
      </Button>
    );
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label={t('gift.label')}>
            <Input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="ANB-…"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-11 font-mono"
            />
          </Field>
        </div>
        <Button type="submit" loading={busy} disabled={!code.trim()}>
          {t('gift.redeem')}
        </Button>
      </div>
      <FormError>{error}</FormError>
    </form>
  );
}
