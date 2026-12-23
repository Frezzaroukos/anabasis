import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Flag, Gift, RefreshCw, Search } from 'lucide-react';
import { useAccount } from '@/lib/api/session';
import {
  api,
  ApiError,
  type AdminReport,
  type AdminStats,
  type AdminTableBreakdown,
  type AdminUser,
} from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Card } from '@/components/ui/Section';
import { cn } from '@/lib/utils';
import { WithdrawalsPanel } from './WithdrawalsPanel';
import {
  countAccounts,
  filterUsers,
  formatBytes,
  formatUptime,
  type AdminFilter,
} from './utils';
import { formatDay, formatMoment } from '@/lib/format';
import { formatNumber } from '@/lib/number';

/** Server error code → i18n key (server/API-CONTRACT.md). */
const ERROR_KEY_BY_CODE: Record<string, string> = {
  self_disable: 'admin.errorSelfDisable',
  last_admin: 'admin.errorLastAdmin',
};

const FILTERS: AdminFilter[] = ['all', 'trial', 'plan', 'expired', 'disabled'];
const GRANT_DAYS = [7, 30, 60, 90, 365];

type LoadState = 'loading' | 'ready' | 'error';

/**
 * /admin — server/API-CONTRACT.md «Admin».
 *
 * Ήταν ένας πίνακας 7 στηλών σε `overflow-x-auto` που, όσο φόρτωνε ή όταν
 * αποτύγχανε, έδειχνε ΚΕΝΟ: `{(users ?? []).map(...)}` δεν ξεχωρίζει το
 * «φορτώνει» από το «δεν υπάρχει κανείς». Τώρα κάθε κατάσταση λέει τι
 * συμβαίνει, και η λίστα είναι κάρτες — διαβάζονται και στο κινητό, από όπου
 * θα κοιτάς όταν σου γράψει κάποιος ότι δεν μπορεί να μπει.
 */
export function AdminPage() {
  const { t } = useTranslation();
  const account = useAccount();

  const [state, setState] = useState<LoadState>('loading');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<AdminFilter>('all');
  const [confirmToggle, setConfirmToggle] = useState<AdminUser | null>(null);
  const [confirmReset, setConfirmReset] = useState<AdminUser | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<{ id: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [compDays, setCompDays] = useState('60');
  const [compBusy, setCompBusy] = useState(false);
  const [compCode, setCompCode] = useState<string | null>(null);
  const [compCopied, setCompCopied] = useState(false);

  const isAdmin = account?.role === 'admin';

  const load = useCallback(async () => {
    setState('loading');
    try {
      const [u, s] = await Promise.all([api.adminListUsers(), api.adminStats()]);
      setUsers(u);
      setStats(s);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  const shown = useMemo(() => filterUsers(users, query, filter), [users, query, filter]);

  // Hooks πάνω από εδώ, ΠΑΝΤΑ (rules-of-hooks) — το guard έρχεται μετά.
  if (account?.role !== 'admin') return <Navigate to="/" replace />;

  const onToggleDisabled = async (user: AdminUser) => {
    setBusyId(user.id);
    setActionErrorKey(null);
    try {
      await api.adminSetDisabled(user.id, !user.disabled);
      await load();
    } catch (err) {
      // Ο πίνακας απλά δεν αλλάζει — καμία τοπική προσποίηση επιτυχίας.
      // self_disable/last_admin (server guards): μήνυμα ώστε ο admin να ξέρει
      // ΓΙΑΤΙ έμεινε ίδιο, όχι σιωπηλή αποτυχία.
      setActionErrorKey(
        err instanceof ApiError
          ? (ERROR_KEY_BY_CODE[err.code] ?? 'admin.errorGeneric')
          : 'admin.errorGeneric',
      );
    } finally {
      setBusyId(null);
      setConfirmToggle(null);
    }
  };

  const onResetPassword = async (user: AdminUser) => {
    setBusyId(user.id);
    setActionErrorKey(null);
    setTempPassword(null);
    try {
      const res = await api.adminResetPassword(user.id);
      setTempPassword({ id: user.id, password: res.temp_password });
    } catch {
      setActionErrorKey('admin.resetError');
    } finally {
      setBusyId(null);
      setConfirmReset(null);
    }
  };

  const onSetPlan = async (
    user: AdminUser,
    plan: 'free' | 'pro',
    days?: number,
    indefinite?: boolean,
  ) => {
    if (busyPlanId) return;
    setBusyPlanId(user.id);
    setActionErrorKey(null);
    try {
      await api.adminSetPlan(user.id, plan, days, indefinite);
      await load();
    } catch {
      setActionErrorKey('admin.planError');
    } finally {
      setBusyPlanId(null);
    }
  };

  const onCreateCompCode = async () => {
    if (compBusy) return;
    setCompBusy(true);
    setActionErrorKey(null);
    setCompCode(null);
    try {
      const res = await api.adminCreateCompCode(
        compDays === 'forever' ? undefined : Number(compDays),
        compDays === 'forever',
      );
      setCompCode(res.code);
    } catch {
      setActionErrorKey('admin.codeError');
    } finally {
      setCompBusy(false);
    }
  };

  const copyCompCode = () => {
    if (!compCode) return;
    void navigator.clipboard?.writeText(compCode);
    setCompCopied(true);
    globalThis.setTimeout(() => setCompCopied(false), 2000);
  };

  const onCopy = () => {
    if (!tempPassword) return;
    void navigator.clipboard?.writeText(tempPassword.password);
    setCopied(true);
    globalThis.setTimeout(() => setCopied(false), 2000);
  };

  const filtering = query.trim() !== '' || filter !== 'all';

  return (
    <div className="space-y-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">{t('admin.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('admin.subtitle')}</p>
        </div>
        <Button
          variant="outline"
          size="icon"
          aria-label={t('admin.refresh')}
          disabled={state === 'loading'}
          onClick={() => void load()}
        >
          <RefreshCw className={cn('h-4 w-4', state === 'loading' && 'animate-spin')} />
        </Button>
      </header>

      <Card className="border-primary/20 bg-primary/5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">{t('admin.accessCodeTitle')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('admin.accessCodeHint')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={t('admin.grantDays')}
              value={compDays}
              onChange={(e) => setCompDays(e.target.value)}
              disabled={compBusy}
              className="w-36"
            >
              {GRANT_DAYS.map((days) => (
                <option key={days} value={days}>
                  {t('admin.days', { count: days })}
                </option>
              ))}
              <option value="forever">{t('admin.forever')}</option>
            </Select>
            <Button size="sm" loading={compBusy} onClick={() => void onCreateCompCode()}>
              <Gift className="h-4 w-4" aria-hidden />
              {t('admin.createCode')}
            </Button>
          </div>
        </div>
        {compCode && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-card p-3">
            <code className="min-w-0 flex-1 break-all font-mono text-xs">{compCode}</code>
            <Button size="sm" variant="outline" onClick={copyCompCode}>
              {compCopied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {compCopied ? t('admin.copied') : t('admin.copy')}
            </Button>
            <p className="basis-full text-xs text-muted-foreground">{t('admin.codeShownOnce')}</p>
          </div>
        )}
      </Card>

      <StatsPanel state={state} stats={stats} users={users} />

      {state === 'error' && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-destructive" role="alert">
            {t('admin.loadError')}
          </p>
          <Button variant="outline" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </Card>
      )}

      {actionErrorKey && (
        <p className="text-sm text-destructive" role="alert">
          {t(actionErrorKey)}
        </p>
      )}

      {state !== 'error' && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              {t('admin.usersHeading')}
            </h2>
            {state === 'ready' && (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {t('admin.showingCount', { shown: shown.length, total: users.length })}
              </span>
            )}
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.searchPlaceholder')}
              aria-label={t('admin.searchPlaceholder')}
              className="h-11 pl-9"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={cn(
                  'h-9 rounded-full px-3 text-xs font-medium transition-colors duration-150',
                  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  filter === f
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-elevated text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {t(`admin.filter.${f}`)}
              </button>
            ))}
          </div>

          {state === 'loading' && <UserSkeleton />}

          {state === 'ready' && shown.length === 0 && (
            <Card className="text-center">
              <p className="text-sm text-muted-foreground">
                {users.length === 0 ? t('admin.noUsers') : t('admin.noResults')}
              </p>
              {filtering && users.length > 0 && (
                <Button
                  variant="outline"
                  className="mt-3"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  {t('admin.clearFilters')}
                </Button>
              )}
            </Card>
          )}

          {state === 'ready' &&
            shown.map((u) => (
              <UserCard
                key={u.id}
                user={u}
                isSelf={u.id === account.id}
                busy={busyId === u.id}
                planBusy={busyPlanId === u.id}
                tempPassword={tempPassword?.id === u.id ? tempPassword.password : null}
                copied={copied}
                onCopy={onCopy}
                onDismissPassword={() => setTempPassword(null)}
                onToggle={() => setConfirmToggle(u)}
                onReset={() => setConfirmReset(u)}
                onPlan={(plan) => void onSetPlan(u, plan)}
                onGrant={(days, indefinite) => void onSetPlan(u, 'pro', days, indefinite)}
              />
            ))}
        </section>
      )}

      <WithdrawalsPanel />

      <ReportsPanel />

      <ConfirmDialog
        open={confirmToggle != null}
        title={
          confirmToggle?.disabled ? t('admin.enableConfirmTitle') : t('admin.disableConfirmTitle')
        }
        description={`${confirmToggle?.email ?? ''} — ${
          confirmToggle?.disabled ? t('admin.enableConfirmDesc') : t('admin.disableConfirmDesc')
        }`}
        confirmLabel={t('common.confirm')}
        cancelLabel={t('common.cancel')}
        destructive={!confirmToggle?.disabled}
        onConfirm={() => {
          if (confirmToggle) void onToggleDisabled(confirmToggle);
        }}
        onCancel={() => setConfirmToggle(null)}
      />

      <ConfirmDialog
        open={confirmReset != null}
        title={t('admin.resetConfirmTitle')}
        description={`${confirmReset?.email ?? ''} — ${t('admin.resetConfirmDesc')}`}
        confirmLabel={t('common.confirm')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (confirmReset) void onResetPassword(confirmReset);
        }}
        onCancel={() => setConfirmReset(null)}
      />
    </div>
  );
}

type ReportsFilter = 'open' | 'reviewed' | 'all';

/**
 * Αναφορές χρηστών προς χειροκίνητο έλεγχο (GET /api/admin/reports). Δεν
 * υπάρχει automated moderation: ο admin βλέπει ποιος/τι/πότε και σημαίνει την
 * αναφορά ως ελεγμένη. Η λίστα φορτώνεται ανεξάρτητα από τους χρήστες, ώστε
 * ένα αργό/σπασμένο reports endpoint να μη ρίχνει όλη τη σελίδα.
 */
function ReportsPanel() {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<ReportsFilter>('open');
  const [state, setState] = useState<LoadState>('loading');
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState(false);
  const [clearing, setClearing] = useState<AdminReport | null>(null);

  const load = useCallback(async (f: ReportsFilter) => {
    setState('loading');
    try {
      const rows = await api.adminReports(f === 'all' ? undefined : f);
      setReports(rows);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  /** Ή παραβιάζει τους όρους και αδειάζει το προφίλ, ή δεν αλλάζει τίποτα. */
  const onReview = async (id: string, clearProfile: boolean) => {
    if (busyId) return;
    setClearing(null);
    setBusyId(id);
    setActionError(false);
    try {
      await api.adminReviewReport(id, clearProfile ? 'reviewed' : 'dismissed', clearProfile);
      await load(filter);
    } catch {
      setActionError(true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">
          {t('admin.reportsHeading')}
        </h2>
        {state === 'ready' && (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {reports.length}
          </span>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('admin.reportsHint')}</p>

      <div className="flex flex-wrap gap-2">
        {(['open', 'reviewed', 'all'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className={cn(
              'h-9 rounded-full px-3 text-xs font-medium transition-colors duration-150',
              'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
              filter === f
                ? 'bg-primary text-primary-foreground'
                : 'bg-elevated text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {t(`admin.reportsFilter${f[0]!.toUpperCase()}${f.slice(1)}`)}
          </button>
        ))}
      </div>

      {state === 'error' && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-destructive" role="alert">
            {t('admin.reportsLoadError')}
          </p>
          <Button variant="outline" onClick={() => void load(filter)}>
            {t('common.retry')}
          </Button>
        </Card>
      )}

      {state === 'loading' && (
        <div className="space-y-2" aria-hidden>
          <div className="h-24 animate-pulse rounded-xl bg-card" />
          <div className="h-24 animate-pulse rounded-xl bg-card" />
        </div>
      )}

      {actionError && (
        <p className="text-sm text-destructive" role="alert">
          {t('admin.reportsReviewError')}
        </p>
      )}

      {state === 'ready' && reports.length === 0 && (
        <Card className="text-center">
          <p className="text-sm text-muted-foreground">{t('admin.reportsEmpty')}</p>
        </Card>
      )}

      {state === 'ready' &&
        reports.map((r) => (
          <Card key={r.id}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                <Flag className="h-3 w-3" aria-hidden />
                {t(`friends.reasons.${r.reason}`)}
              </span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs font-semibold',
                  r.status === 'open'
                    ? 'bg-destructive/15 text-destructive'
                    : 'bg-elevated text-muted-foreground',
                )}
              >
                {t(`admin.reportStatus.${r.status}`)}
              </span>
              {r.reviewed_at && (
                <span className="text-xs text-muted-foreground">
                  {t('admin.reportsReviewed')}: {formatMoment(r.reviewed_at)}
                </span>
              )}
              <span className="ml-auto text-xs text-muted-foreground">
                {formatMoment(r.created_at)}
              </span>
            </div>

            <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field
                label={t('admin.reportsReporter')}
                value={r.reporter_username ?? r.reporter_id}
              />
              <Field
                label={t('admin.reportsTarget')}
                value={`@${r.target_username}`}
              />
            </dl>

            {r.note && (
              <p className="mt-2 rounded-md bg-elevated px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
                <span className="font-semibold text-foreground">{t('admin.reportsNote')}: </span>
                {r.note}
              </p>
            )}

            {r.status === 'open' && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  loading={busyId === r.id}
                  onClick={() => void onReview(r.id, false)}
                >
                  {t('admin.reportsDismiss')}
                </Button>
                <Button
                  variant="destructive"
                  disabled={busyId !== null}
                  onClick={() => setClearing(r)}
                >
                  {t('admin.reportsClear')}
                </Button>
              </div>
            )}
          </Card>
        ))}
      <ConfirmDialog
        open={clearing !== null}
        title={t('admin.reportsClearTitle', { name: clearing?.target_username })}
        description={t('admin.reportsClearText')}
        confirmLabel={t('admin.reportsClear')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => clearing && void onReview(clearing.id, true)}
        onCancel={() => setClearing(null)}
      />
    </section>
  );
}

function StatsPanel({
  state,
  stats,
  users,
}: {
  state: LoadState;
  stats: AdminStats | null;
  users: AdminUser[];
}) {
  const { t } = useTranslation();
  const num = formatNumber;

  if (state === 'loading' && !stats) {
    return (
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-[4.75rem] animate-pulse rounded-xl bg-card" />
        ))}
      </section>
    );
  }
  if (!stats) return null;
  const counts = countAccounts(users);

  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label={t('admin.usersHeading')} value={num(counts.all)} />
      <StatTile label={t('admin.filter.trial')} value={num(counts.trial)} />
      <StatTile
        label={t('admin.filter.plan')}
        value={num(counts.plan)}
        hint={
          counts.plan > 0
            ? t('admin.planHint', { paid: num(counts.paid), gifts: num(counts.plan - counts.paid) })
            : undefined
        }
      />
      <StatTile label={t('admin.filter.expired')} value={num(counts.expired)} />
      <StatTile label={t('admin.statSessions')} value={num(stats.sessions)} />
      <StatTile label={t('admin.statRows')} value={num(stats.rows)} />
      {/* db_size_bytes είναι nullable: ο server γυρνά null όταν δεν διαβάζεται
          το αρχείο. «—» αντί για «0 B», που θα ήταν ψέμα. */}
      <StatTile
        label={t('admin.statDbSize')}
        value={stats.db_size_bytes == null ? null : formatBytes(stats.db_size_bytes)}
      />
      <StatTile label={t('admin.statUptime')} value={formatUptime(stats.uptime_seconds)} />
    </section>
  );
}

function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="rounded-xl bg-card p-3 shadow-elevated">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-xl tabular-nums">{value ?? '—'}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function UserSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="h-32 animate-pulse rounded-xl bg-card" />
      ))}
    </div>
  );
}

function UserCard({
  user,
  isSelf,
  busy,
  planBusy,
  tempPassword,
  copied,
  onCopy,
  onDismissPassword,
  onToggle,
  onReset,
  onPlan,
  onGrant,
}: {
  user: AdminUser;
  isSelf: boolean;
  busy: boolean;
  planBusy: boolean;
  tempPassword: string | null;
  copied: boolean;
  onCopy: () => void;
  onDismissPassword: () => void;
  onToggle: () => void;
  onReset: () => void;
  onPlan: (plan: 'free' | 'pro') => void;
  onGrant: (days: number | undefined, indefinite: boolean) => void;
}) {
  const { t } = useTranslation();
  const [showRows, setShowRows] = useState(false);
  const [grantDays, setGrantDays] = useState('60');
  const { level, until } = user.access;
  // Πληρωμένο πλάνο κλείνει με επιστροφή χρημάτων στο Stripe· ο διαχειριστής έχει πάντα πρόσβαση.
  const canGrant = level !== 'admin' && !user.plan_active;
  const canRevoke = level !== 'admin' && user.plan_active && user.plan_source !== 'stripe';

  return (
    <Card className={cn(user.disabled && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 grow basis-full break-all font-mono text-sm sm:basis-0">{user.email}</p>
        {isSelf && <Tag>{t('admin.you')}</Tag>}
        {level !== 'open' && (
          <Tag className={user.access.allowed && level !== 'trial' ? 'bg-primary/10 text-primary' : ''}>
            {t(`admin.level.${level}`)}
          </Tag>
        )}
        {user.disabled && (
          <Tag className="bg-destructive/15 text-destructive">{t('admin.statusDisabled')}</Tag>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Field label={t('admin.colCreated')} value={formatDay(user.created_at)} />
        {/* Ποτέ συγχρονισμένος ≠ συγχρονισμένος τώρα — «—», όχι σημερινή ημερομηνία. */}
        <Field
          label={t('admin.colLastSync')}
          value={user.last_sync_at ? formatMoment(user.last_sync_at) : null}
        />
        <Field label={t('admin.colRows')} value={formatNumber(user.row_count)} />
        <Field label={t('admin.colSessions')} value={String(user.sessions)} />
        <Field
          label={t('admin.colProvider')}
          value={t(`admin.provider.${user.auth_provider ?? 'password'}`)}
        />
        <Field
          label={t('admin.colAccess')}
          value={
            level === 'expired' && !until
              ? null
              : until
                ? t(level === 'expired' ? 'admin.endedOn' : 'admin.until', { date: formatDay(until) })
                : t('admin.noExpiry')
          }
        />
        {user.plan_active && (
          <Field
            label={t('admin.colPayment')}
            value={t(user.plan_source === 'stripe' ? 'admin.paid' : 'admin.gift')}
          />
        )}
      </dl>

      <div className="mt-4 flex flex-wrap gap-2">
        {/* Ο server απορρίπτει το self-disable (guard). Ένα κουμπί που πάντα
            αποτυγχάνει είναι θόρυβος — δεν το προσφέρουμε καθόλου. */}
        {!isSelf && (
          <Button variant="outline" disabled={busy} onClick={onToggle}>
            {user.disabled ? t('admin.enable') : t('admin.disable')}
          </Button>
        )}
        {!isSelf && (
          <Button variant="ghost" disabled={busy} onClick={onReset}>
            {t('admin.resetPassword')}
          </Button>
        )}
        {canRevoke && (
          <Button
            variant="outline"
            disabled={busy || planBusy}
            onClick={() => onPlan('free')}
          >
            {planBusy ? t('common.loading') : t('admin.revokeAccess')}
          </Button>
        )}
        {canGrant && (
          <span className="inline-flex flex-wrap items-center gap-2">
            <Select
              aria-label={t('admin.grantDays')}
              value={grantDays}
              onChange={(e) => setGrantDays(e.target.value)}
              disabled={busy || planBusy}
              className="w-36"
            >
              {GRANT_DAYS.map((days) => (
                <option key={days} value={days}>
                  {t('admin.days', { count: days })}
                </option>
              ))}
              <option value="forever">{t('admin.forever')}</option>
            </Select>
            <Button
              variant="outline"
              disabled={busy || planBusy}
              onClick={() =>
                grantDays === 'forever'
                  ? onGrant(undefined, true)
                  : onGrant(Number(grantDays), false)
              }
            >
              <Gift className="h-4 w-4" aria-hidden />
              {planBusy ? t('common.loading') : t('admin.grantAccess')}
            </Button>
          </span>
        )}
        <Button
          variant="ghost"
          aria-expanded={showRows}
          onClick={() => setShowRows((v) => !v)}
        >
          {showRows ? t('admin.hideRows') : t('admin.showRows')}
        </Button>
      </div>

      {tempPassword && (
        <div className="mt-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-sm font-semibold text-primary">
            {t('admin.tempPasswordTitle')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t('admin.tempPasswordWarning')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-elevated px-2 py-1.5 font-mono text-sm">
              {tempPassword}
            </code>
            <Button size="sm" variant="outline" className="h-11" onClick={onCopy}>
              {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
              {copied ? t('admin.copied') : t('admin.copy')}
            </Button>
            <Button size="sm" variant="ghost" className="h-11" onClick={onDismissPassword}>
              {t('admin.dismiss')}
            </Button>
          </div>
        </div>
      )}

      {showRows && <RowBreakdown userId={user.id} />}
    </Card>
  );
}

function Tag({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full bg-elevated px-2 py-0.5 text-sm font-semibold text-foreground',
        className,
      )}
    >
      {children}
    </span>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-md bg-elevated px-2.5 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      {/* null = δεν υπάρχει τιμή. «—», ποτέ ψεύτικο μηδέν/σημερινή ώρα. */}
      <dd className="mt-0.5 break-words font-mono text-xs tabular-nums">{value ?? '—'}</dd>
    </div>
  );
}

/**
 * Ανάλυση sync_rows ανά πίνακα — lazy: φορτώνει μόνο όταν ο admin την ανοίξει,
 * ώστε μια λίστα με δεκάδες χρήστες να μη χτυπά ένα request ανά κάρτα.
 */
function RowBreakdown({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<LoadState>('loading');
  const [rows, setRows] = useState<AdminTableBreakdown[]>([]);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    api
      .adminUserRows(userId)
      .then((r) => {
        if (cancelled) return;
        setRows(r);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (state === 'loading') {
    return <div className="mt-3 h-24 animate-pulse rounded-lg bg-elevated" aria-hidden />;
  }
  if (state === 'error') {
    return (
      <p className="mt-3 text-xs text-destructive" role="alert">
        {t('admin.rowsError')}
      </p>
    );
  }
  if (rows.length === 0) {
    return <p className="mt-3 text-xs text-muted-foreground">{t('admin.rowsEmpty')}</p>;
  }

  return (
    <div className="mt-3 overflow-hidden rounded-lg bg-elevated">
      <table className="w-full text-left text-xs">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{t('admin.colTable')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('admin.colRows')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('admin.colDeleted')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.tbl} className="border-t border-border/40">
              <td className="px-3 py-1.5 font-mono">{r.tbl}</td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                {formatNumber(r.row_count)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted-foreground">
                {formatNumber(r.deleted_count)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
