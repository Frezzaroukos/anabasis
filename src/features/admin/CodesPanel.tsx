import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Card } from '@/components/ui/Section';
import { offerText } from '@/features/account/offerText';
import { api } from '@/lib/api/client';
import type { AdminCode } from '@/lib/api/types';
import { formatDay } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CodeSheet } from './CodeSheet';

/** Ποιος κωδικός δόθηκε, σε ποιον, και τι απέγινε. */
export function CodesPanel() {
  const { t } = useTranslation();
  const [codes, setCodes] = useState<AdminCode[]>();
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<AdminCode | null>(null);

  const load = useCallback(
    () =>
      api.adminCodes().then(
        (list) => {
          setCodes(list);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );
  useEffect(() => void load(), [load]);

  const revoke = async (code: AdminCode) => {
    setRevoking(null);
    await api.adminRevokeCode(code.id).catch(() => setFailed(true));
    await load();
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="font-display text-lg font-semibold">{t('codes.heading')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('codes.hint')}</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" aria-hidden />
          {t('codes.new')}
        </Button>
      </div>

      {failed && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {t('codes.loadError')}
        </p>
      )}
      {codes && codes.length > 0 && (
        <ul className="mt-4 divide-y divide-border/60">
          {codes.map((code) => (
            <li key={code.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <div className={cn('min-w-0 flex-1 basis-56', !code.live && 'text-muted-foreground')}>
                <p className="font-semibold">{code.note || `${code.prefix}…`}</p>
                <p className="text-sm">{offerText(t, code.offer)}</p>
                <p className="mt-0.5 break-words text-sm text-muted-foreground">{fate(code)}</p>
              </div>
              {code.live && (
                <Button variant="ghost" className="-ml-4 sm:ml-0" onClick={() => setRevoking(code)}>
                  {t('codes.revoke')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <CodeSheet open={creating} onClose={() => setCreating(false)} onCreated={() => void load()} />
      <ConfirmDialog
        open={revoking != null}
        title={t('codes.revokeTitle')}
        description={t('codes.revokeText')}
        confirmLabel={t('codes.revoke')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (revoking) void revoke(revoking);
        }}
        onCancel={() => setRevoking(null)}
      />
    </Card>
  );

  function fate(code: AdminCode): string {
    const people = code.used_by.map(({ email, used_at }) =>
      t('codes.usedBy', { email, date: formatDay(used_at) }),
    );
    const left = code.max_uses - code.uses;
    const state = code.revoked
      ? t('codes.revoked')
      : !code.live && left > 0
        ? t('codes.ended')
        : left > 0
          ? t(code.uses > 0 ? 'codes.left' : 'codes.unused', { count: left })
          : '';
    const until =
      code.live && code.redeem_by ? t('codes.usableUntil', { date: formatDay(code.redeem_by) }) : '';
    return [...people, state, until].filter(Boolean).join(' · ');
  }
}
