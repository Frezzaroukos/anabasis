import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Field, Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { BottomSheet } from '@/components/ui/sheet';
import { errorText } from '@/features/account/errorText';
import { FormError } from '@/features/account/fields';
import { offerText } from '@/features/account/offerText';
import { api } from '@/lib/api/client';
import type { AdminCode, Offer } from '@/lib/api/types';
import { FreeChoice, type FreeOffer } from './FreeChoice';

const PERCENTS = [10, 20, 30, 50];

export function CodeSheet({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const [created, setCreated] = useState<(AdminCode & { code: string }) | null>(null);
  const close = () => {
    onClose();
    setCreated(null);
  };
  return (
    <BottomSheet open={open} onClose={close} title={t('codes.new')}>
      {created ? (
        <Ready created={created} onDone={close} />
      ) : (
        <NewCode
          onCreated={(code) => {
            setCreated(code);
            onCreated();
          }}
        />
      )}
    </BottomSheet>
  );
}

function NewCode({ onCreated }: { onCreated: (code: AdminCode & { code: string }) => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<'free' | 'discount'>('free');
  const [free, setFree] = useState<FreeOffer>({ kind: 'open' });
  const [percent, setPercent] = useState('30');
  const [scope, setScope] = useState<'first' | 'every'>('first');
  const [note, setNote] = useState('');
  const [people, setPeople] = useState('1');
  const [redeemBy, setRedeemBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const offer: Offer =
      kind === 'free'
        ? free
        : { kind: 'discount', percent: Math.round(Number(percent)), every_payment: scope === 'every' };
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await api.adminCreateCode({
          offer,
          note: note.trim(),
          max_uses: Math.round(Number(people)),
          ...(redeemBy && { redeem_by: redeemBy }),
        }),
      );
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-6 p-4">
      <Segmented
        label={t('codes.what')}
        value={kind}
        options={[
          { value: 'free', label: t('codes.free') },
          { value: 'discount', label: t('codes.discount') },
        ]}
        onChange={setKind}
      />
      {kind === 'free' ? (
        <FreeChoice value={free} onChange={setFree} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            {PERCENTS.map((n) => (
              <Chip key={n} selected={percent === String(n)} onClick={() => setPercent(String(n))}>
                {`${n}%`}
              </Chip>
            ))}
            <Field label={t('codes.percent')}>
              <Input
                type="number"
                inputMode="numeric"
                required
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
                className="w-24"
              />
            </Field>
          </div>
          <Segmented
            label={t('codes.scope')}
            value={scope}
            options={[
              { value: 'first', label: t('codes.first') },
              { value: 'every', label: t('codes.every') },
            ]}
            onChange={setScope}
          />
        </div>
      )}
      <Field label={t('codes.note')}>
        <Input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('codes.people')}>
          <Input
            type="number"
            inputMode="numeric"
            required
            value={people}
            onChange={(e) => setPeople(e.target.value)}
          />
        </Field>
        <Field label={t('codes.redeemBy')}>
          <Input type="date" value={redeemBy} onChange={(e) => setRedeemBy(e.target.value)} />
        </Field>
      </div>
      <FormError>{error}</FormError>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {t('codes.create')}
      </Button>
    </form>
  );
}

function Ready({ created, onDone }: { created: AdminCode & { code: string }; onDone: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/code/${created.code}`;

  const copy = async () => {
    await navigator.clipboard.writeText(link).then(
      () => setCopied(true),
      () => {
        /* ο σύνδεσμος είναι γραμμένος από πάνω */
      },
    );
  };

  return (
    <div className="space-y-5 p-4">
      <div>
        <p className="font-display text-xl font-bold">{offerText(t, created.offer)}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('codes.ready')}</p>
      </div>
      <p className="select-all break-all rounded-lg bg-elevated p-3 text-sm font-medium">{link}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void copy()}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {t(copied ? 'admin.copied' : 'codes.copyLink')}
        </Button>
        {'share' in navigator && (
          <Button
            variant="secondary"
            onClick={() =>
              void navigator.share({ text: t('codes.shareText'), url: link }).catch(() => {
                /* έκλεισε το παράθυρο χωρίς να στείλει */
              })
            }
          >
            <Share2 className="h-4 w-4" aria-hidden />
            {t('codes.share')}
          </Button>
        )}
        <Button variant="ghost" onClick={onDone}>
          {t('common.close')}
        </Button>
      </div>
    </div>
  );
}
