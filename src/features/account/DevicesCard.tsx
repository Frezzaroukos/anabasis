import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Monitor, Smartphone } from 'lucide-react';
import { api } from '@/lib/api/client';
import type { AuthSession } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Card, SectionTitle } from '@/components/ui/Section';
import { errorText } from './errorText';
import { FormError } from './fields';

const OS = [
  ['iPhone', /iPhone/],
  ['iPad', /iPad/],
  ['Android', /Android/],
  ['Windows', /Windows/],
  ['Mac', /Mac OS/],
  ['Linux', /Linux/],
] as const;

const BROWSERS = [
  ['Edge', /Edg/],
  ['Opera', /OPR\//],
  ['Samsung Internet', /SamsungBrowser/],
  ['Firefox', /Firefox|FxiOS/],
  ['Chrome', /Chrome|CriOS/],
  ['Safari', /Safari/],
] as const;

function deviceName(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const find = (list: readonly (readonly [string, RegExp])[]) =>
    list.find(([, pattern]) => pattern.test(userAgent))?.[0];
  return [find(OS), find(BROWSERS)].filter(Boolean).join(' · ') || null;
}

/** Πού είναι ανοιχτός ο λογαριασμός. Η τρέχουσα συσκευή έχει το κανονικό «Αποσύνδεση». */
export function DevicesCard() {
  const { t, i18n } = useTranslation();
  const [sessions, setSessions] = useState<AuthSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setSessions(await api.sessions());
  }, []);

  const run = useCallback(
    async (id: string, work: () => Promise<unknown>) => {
      setBusy(id);
      setError(null);
      try {
        await work();
      } catch (err) {
        setError(errorText(t, err));
      } finally {
        setBusy(null);
      }
    },
    [t],
  );

  useEffect(() => {
    void run('load', load);
  }, [run, load]);

  const others = sessions?.filter((s) => !s.current) ?? [];

  return (
    <Card>
      <SectionTitle>{t('account.sessions')}</SectionTitle>
      {busy === 'load' && !sessions && (
        <div className="h-24 animate-pulse rounded-md bg-elevated" role="status" aria-label={t('common.loading')} />
      )}
      <ul className="divide-y divide-border">
        {sessions?.map((session) => {
          const phone = /iPhone|Android/.test(session.user_agent ?? '');
          const Icon = phone ? Smartphone : Monitor;
          return (
            <li key={session.id} className="flex items-center gap-3 py-2.5">
              <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {deviceName(session.user_agent) ?? t('account.unknownDevice')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {session.current
                    ? t('account.thisDevice')
                    : t('account.lastUsed', {
                        date: new Date(
                          session.last_used_at ?? session.created_at,
                        ).toLocaleDateString(i18n.resolvedLanguage),
                      })}
                </p>
              </div>
              {!session.current && (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy === session.id}
                  onClick={() =>
                    void run(session.id, async () => {
                      await api.revokeSession(session.id);
                      await load();
                    })
                  }
                >
                  {t('account.revokeSession')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <FormError>{error}</FormError>
      {others.length > 1 && (
        <Button
          variant="outline"
          className="mt-3"
          loading={busy === 'others'}
          onClick={() =>
            void run('others', async () => {
              await api.logoutOthers();
              await load();
            })
          }
        >
          {t('account.logoutOthers')}
        </Button>
      )}
    </Card>
  );
}
