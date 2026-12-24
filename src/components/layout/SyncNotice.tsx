import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { CloudAlert } from 'lucide-react';
import { formatDay } from '@/lib/format';
import type { HeldRow } from '@/lib/sync/batches';
import { useSyncStatus } from '@/lib/sync/status';

const SHOWN = 5;

/** Ό,τι έμεινε μόνο σε αυτή τη συσκευή και δεν θα ανέβει μόνο του. */
export function SyncNotice() {
  const { t } = useTranslation();
  const { state, held } = useSyncStatus();
  const isFull = state === 'full';
  if (!isFull && held.length === 0) return null;

  return (
    <div
      role="status"
      className="mt-3 flex items-start gap-3 rounded-lg border border-border bg-elevated px-4 py-3 text-sm first:mt-0"
    >
      <CloudAlert className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 space-y-3">
        {isFull && (
          <div>
            <p className="font-medium">{t('account.fullTitle')}</p>
            <p className="text-muted-foreground">{t('account.fullHint')}</p>
          </div>
        )}
        {held.length > 0 && (
          <div>
            <p className="font-medium">{t('account.heldTitle', { count: held.length })}</p>
            <ul>
              {held.slice(0, SHOWN).map((row) => (
                <HeldEntry key={`${row.tbl}/${row.id}`} row={row} />
              ))}
            </ul>
            {held.length > SHOWN && <p>{t('account.heldMore', { count: held.length - SHOWN })}</p>}
            <p className="text-muted-foreground">{t('account.heldHint', { count: held.length })}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function HeldEntry({ row }: { row: HeldRow }) {
  const { t } = useTranslation();
  const kind = t(`account.entry.${row.tbl}`, { defaultValue: t('account.entry.other') });
  const label = [kind, row.name, row.day && formatDay(row.day, 'medium')].filter(Boolean).join(', ');
  return (
    <li className="break-words">
      {row.path ? (
        <Link to={row.path} className="inline-flex min-h-11 items-center underline underline-offset-2">
          {label}
        </Link>
      ) : (
        label
      )}
    </li>
  );
}
