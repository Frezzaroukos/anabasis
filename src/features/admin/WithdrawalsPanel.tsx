import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api/client';
import type { AdminWithdrawal } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/Section';
import { formatDay } from '@/lib/format';

/** Δηλώσεις υπαναχώρησης. Κρύβεται όσο δεν υπάρχει καμία. */
export function WithdrawalsPanel() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<AdminWithdrawal[]>([]);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.adminWithdrawals());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markDone = async (id: string) => {
    setBusyId(id);
    try {
      await api.adminWithdrawalDone(id);
      await load();
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  };

  if (rows.length === 0 && !failed) return null;

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-foreground">
        {t('admin.withdrawals.heading')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('admin.withdrawals.hint')}</p>
      {failed && (
        <p className="text-sm text-destructive" role="alert">
          {t('admin.errorGeneric')}
        </p>
      )}
      {rows.map((row) => (
        <Card key={row.id} className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p className="break-words font-semibold">
              {row.name} · {t(`withdraw.${row.plan}`)}
            </p>
            <p className="break-all text-muted-foreground">
              {row.email} · {row.id}
            </p>
            <p className="text-muted-foreground">
              {t('admin.withdrawals.submitted', { date: formatDay(row.created_at) })}
              {' · '}
              {row.last_payment_at
                ? t('admin.withdrawals.lastPayment', { date: formatDay(row.last_payment_at) })
                : t('admin.withdrawals.noPayment')}
            </p>
            {!row.confirmed && !row.done_at && (
              <p className="mt-1 text-foreground">{t('admin.withdrawals.unconfirmed')}</p>
            )}
          </div>
          {row.done_at ? (
            <p className="text-sm text-muted-foreground">
              {t('admin.withdrawals.closed', { date: formatDay(row.done_at) })}
            </p>
          ) : (
            <Button
              variant="outline"
              loading={busyId === row.id}
              onClick={() => void markDone(row.id)}
            >
              {t('admin.withdrawals.done')}
            </Button>
          )}
        </Card>
      ))}
    </section>
  );
}
