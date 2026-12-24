import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Mail } from 'lucide-react';
import { landingPath } from '@/i18n';
import { api, googleSignInUrl, IS_DESKTOP_APP } from '@/lib/api/client';
import type { SentCode, SignInMethods, SignInResponse } from '@/lib/api/types';
import { isLoggedIn, useAccount } from '@/lib/api/session';
import { db } from '@/lib/db';
import { getCurrentUserId } from '@/lib/db/session';
import { isAccountProfile } from '@/lib/db/accountProfiles';
import { downloadMyData } from '@/lib/download';
import { setOnboarded } from '@/lib/onboarding';
import { setSafetyAck } from '@/lib/safety';
import { AscentPanel } from '@/components/AscentPanel';
import { Ridges } from '@/features/ascent/Ridges';
import { MOUNTAINS } from '@/lib/ascent';
import { Wordmark } from '@/components/Logo';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { LoadingState } from '@/components/ui/loading-state';
import { Spinner } from '@/components/ui/spinner';
import { useAppBootReady } from '@/app/BootContext';
import { codeText, errorText } from './errorText';
import { FormError, PasswordField } from './fields';
import { GoogleMark } from './GoogleMark';
import {
  readPendingCode,
  rememberNext,
  savePendingCode,
  takeNext,
  type PendingCode,
} from './signInFlow';
import { useBillingConfig } from './useBillingConfig';
import { useCountdown } from './useCountdown';

type SignIn = () => Promise<SignInResponse>;

/** Η είσοδος φέρνει βάση και sync· φορτώνονται μόνο όταν χρειαστούν. */
const auth = () => import('@/lib/api/auth');

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const account = useAccount();
  const [params, setParams] = useSearchParams();
  const fromGoogle = params.get('google') === 'done';
  const [entering, setEntering] = useState(fromGoogle);
  const [error, setError] = useState<string | null>(() => {
    const code = params.get('error');
    return code ? codeText(t, code) : null;
  });
  const started = useRef(false);
  // Διαβάζεται μία φορά: το takeNext() ξεχνά τον προορισμό που επιστρέφει.
  const [signedInPath] = useState(() => (account && !fromGoogle ? takeNext(params) : null));

  const enter = async (signIn: SignIn) => {
    setEntering(true);
    setError(null);
    try {
      const { is_new } = await signIn();
      savePendingCode(null);
      // Όποιος είχε ήδη λογαριασμό έχει κάνει το στήσιμο σε άλλη συσκευή.
      if (!is_new) {
        setOnboarded();
        setSafetyAck();
      }
      navigate(takeNext(), { replace: true });
    } catch (err) {
      // Η είσοδος έγινε αλλά κόπηκε στη μέση: η εκκίνηση ξέρει να τη συνεχίσει.
      if (isLoggedIn()) window.location.assign('/');
      setError(errorText(t, err));
      setEntering(false);
    }
  };

  useEffect(() => {
    // Ήδη συνδεδεμένος: φεύγει αμέσως, και μια δεύτερη πλοήγηση εδώ θα τον κρατούσε.
    if (started.current || signedInPath) return;
    started.current = true;
    rememberNext(params);
    if (fromGoogle) void enter(async () => (await auth()).finishGoogleSignIn());
    if (params.size > 0) setParams({}, { replace: true });
    // Μία φορά, στο άνοιγμα της σελίδας.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (account && !entering) return <Navigate to={signedInPath ?? '/'} replace />;

  return (
    <div className="safe-top safe-bottom grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="relative isolate [--scene:clamp(9.5rem,26svh,15rem)]">
        {/* Στο κινητό το βουνό στέκεται πάνω από τη φόρμα, και τα γράμματα ξεκινούν εκεί που
            τελειώνει. Στον υπολογιστή είναι δίπλα της. */}
        <div
          aria-hidden
          className="absolute inset-x-0 top-[calc(-1*env(safe-area-inset-top,0px))] -z-10 h-[calc(var(--scene)+env(safe-area-inset-top,0px))] [background:var(--sky)] [mask-image:linear-gradient(#000_72%,transparent)] lg:hidden"
        >
          <div className="absolute inset-x-0 bottom-0 h-3/4">
            <Ridges mountain={MOUNTAINS[2]!} />
          </div>
        </div>
        <div className="mx-auto flex min-h-full w-full max-w-[26rem] flex-col px-5 py-6 sm:px-8 lg:gap-10 lg:py-10">
        <header className="flex items-center justify-between">
          <a
            href={landingPath()}
            className="flex min-h-11 items-center rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Wordmark />
          </a>
          <LanguageSwitch />
        </header>
        <main id="main" className="flex flex-1 flex-col pt-[calc(var(--scene)-4rem)] lg:pt-0">
          {entering && (
            <div className="my-auto flex flex-col items-center gap-4 py-20 text-center" role="status">
              <Spinner className="h-7 w-7 border-border border-t-primary" />
              <p className="text-muted-foreground">{t('login.entering')}</p>
            </div>
          )}
          {/* Μένει στη θέση της: μετά από λάθος κωδικό το email είναι ακόμα γραμμένο. */}
          <div hidden={entering} className="flex flex-1 flex-col lg:justify-center">
            <SignInForms error={error} setError={setError} enter={enter} />
          </div>
        </main>
        </div>
      </div>
      <AscentPanel />
    </div>
  );
}

function SignInForms({
  error,
  setError,
  enter,
}: {
  error: string | null;
  setError: (error: string | null) => void;
  enter: (signIn: SignIn) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { methods, failed, retry } = useSignInMethods();
  const { config, failed: noConfig } = useBillingConfig();
  const [pending, setPending] = useState(() => readPendingCode());
  const [email, setEmail] = useState(pending?.email ?? '');
  const [step, setStep] = useState<'start' | 'code' | 'password'>(pending ? 'code' : 'start');
  const [resendIn, setResendIn] = useState(0);

  const go = (next: typeof step) => {
    setError(null);
    setStep(next);
  };

  const keep = (next: PendingCode | null) => {
    savePendingCode(next);
    setPending(next);
  };

  if (step === 'code' && pending) {
    return (
      <CodeStep
        email={pending.email}
        resendIn={resendIn}
        error={error}
        setError={setError}
        onCode={(code) =>
          enter(async () => (await auth()).signInWithCode(pending.email, code, pending.requestId))
        }
        onResent={(requestId) => keep({ email: pending.email, requestId })}
        onBack={() => {
          keep(null);
          go('start');
        }}
      />
    );
  }

  // Η φόρμα εμφανίζεται ολόκληρη: πριν απαντήσει ο server δεν ξέρουμε αν υπάρχει κουμπί
  // Google, και το πεδίο έφευγε κάτω από το δάχτυλο.
  const known = methods && (config || noConfig);
  if (!known && !failed) return <LoadingState label={t('common.loading')} />;

  const trialDays = config?.enabled ? config.trial_days : 0;
  const google = methods?.google && !IS_DESKTOP_APP;
  const usePassword = step === 'password' || methods?.email_code === false;

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="font-display text-4xl font-semibold leading-[1.05] tracking-tight">
          {t('login.title')}
        </h1>
        <p className="min-h-6 text-muted-foreground">
          {trialDays > 0
            ? t('login.trial', { count: trialDays })
            : t(config && !config.enabled && config.plans.length > 0 ? 'login.free' : 'login.subtitle')}
        </p>
      </header>

      <LocalDataNote />

      {failed ? (
        <div className="space-y-3">
          <FormError>{t('login.offline')}</FormError>
          <Button variant="outline" className="w-full" onClick={retry}>
            {t('common.retry')}
          </Button>
        </div>
      ) : (
        <>
          {google && (
            <>
              <Button asChild size="lg" variant="outline" className="w-full bg-card">
                <a href={googleSignInUrl()}>
                  <GoogleMark />
                  {t('login.google')}
                </a>
              </Button>
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                {t('login.or')}
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          )}

          {usePassword ? (
            <PasswordForm
              email={email}
              setEmail={setEmail}
              canSignUp={methods?.password_signup === true}
              canReset={methods?.email_code === true}
              setError={setError}
              enter={enter}
            />
          ) : (
            <EmailForm
              email={email}
              setEmail={setEmail}
              onError={setError}
              onSent={({ request_id, resend_in }) => {
                keep({ email: email.trim(), requestId: request_id });
                setResendIn(resend_in);
                go('code');
              }}
            />
          )}
          <FormError>{error}</FormError>

          {methods?.email_code && (
            <Button
              type="button"
              variant="ghost"
              className="w-full text-muted-foreground"
              onClick={() => go(usePassword ? 'start' : 'password')}
            >
              {t(usePassword ? 'login.useCode' : 'login.usePassword')}
            </Button>
          )}
        </>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        <Trans
          i18nKey="login.consent"
          components={{
            terms: <Link to="/legal/terms" className="underline underline-offset-2" />,
            privacy: <Link to="/legal/privacy" className="underline underline-offset-2" />,
            safety: <Link to="/legal/safety" className="underline underline-offset-2" />,
          }}
        />
      </p>
    </div>
  );
}

function useSignInMethods() {
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    api.signInMethods().then(
      (m) => current && setMethods(m),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  return { methods, failed, retry: () => setAttempt((n) => n + 1) };
}

function EmailForm({
  email,
  setEmail,
  onSent,
  onError,
}: {
  email: string;
  setEmail: (email: string) => void;
  onSent: (sent: SentCode) => void;
  onError: (error: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    onError(null);
    setBusy(true);
    try {
      onSent(await api.emailStart(email.trim(), i18n.resolvedLanguage ?? 'en'));
    } catch (err) {
      onError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <EmailField email={email} setEmail={setEmail} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        <Mail className="h-5 w-5" aria-hidden />
        {t('login.sendCode')}
      </Button>
    </form>
  );
}

function EmailField({ email, setEmail }: { email: string; setEmail: (email: string) => void }) {
  const { t } = useTranslation();
  return (
    <Field label={t('account.email')}>
      <Input
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="h-12"
      />
    </Field>
  );
}

function CodeStep({
  email,
  resendIn,
  error,
  setError,
  onCode,
  onResent,
  onBack,
}: {
  email: string;
  resendIn: number;
  error: string | null;
  setError: (error: string | null) => void;
  onCode: (code: string) => Promise<void>;
  onResent: (requestId: string) => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [seconds, restart] = useCountdown(resendIn);
  const [resent, setResent] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!error) return;
    setCode('');
    input.current?.focus();
  }, [error]);

  const change = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 6);
    setCode(digits);
    if (digits.length === 6 && digits !== code) void onCode(digits);
  };

  const resend = async () => {
    setError(null);
    setCode('');
    try {
      const { request_id, resend_in } = await api.emailStart(email, i18n.resolvedLanguage ?? 'en');
      onResent(request_id);
      restart(resend_in);
      setResent(true);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === 6) void onCode(code);
      }}
    >
      <header className="space-y-2">
        <h1 className="font-display text-4xl font-semibold leading-[1.05] tracking-tight">
          {t('login.codeTitle')}
        </h1>
        <p className="text-muted-foreground">
          <Trans
            i18nKey="login.codeSent"
            values={{ email }}
            components={{ b: <b className="break-all font-semibold text-foreground" /> }}
          />
        </p>
      </header>

      <Field label={t('login.codeLabel')}>
        <Input
          ref={input}
          autoFocus
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => change(e.target.value)}
          aria-invalid={error != null}
          className="h-16 text-center font-mono text-3xl tracking-[0.4em] tap:text-3xl"
        />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" size="lg" className="w-full" disabled={code.length < 6}>
        {t('login.verify')}
      </Button>

      <div className="space-y-1 text-center text-sm text-muted-foreground">
        <p role="status">{resent ? t('login.resent') : t('login.spam')}</p>
        <div className="flex flex-wrap justify-center">
          <Button
            type="button"
            variant="ghost"
            disabled={seconds > 0}
            onClick={() => void resend()}
          >
            {seconds > 0 ? t('login.resendIn', { seconds }) : t('login.resend')}
          </Button>
          <Button type="button" variant="ghost" onClick={onBack}>
            {t('login.changeEmail')}
          </Button>
        </div>
      </div>
    </form>
  );
}

function PasswordForm({
  email,
  setEmail,
  canSignUp,
  canReset,
  setError,
  enter,
}: {
  email: string;
  setEmail: (email: string) => void;
  canSignUp: boolean;
  canReset: boolean;
  setError: (error: string | null) => void;
  enter: (signIn: SignIn) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [password, setPassword] = useState('');
  const [resetSent, setResetSent] = useState(false);

  const reset = async () => {
    setError(null);
    if (!email.trim()) return setError(t('errors.email_required'));
    try {
      await api.passwordResetRequest(email.trim(), i18n.resolvedLanguage ?? 'en');
      setResetSent(true);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const action = submitter?.value === 'signup' ? 'signup' : 'login';
    void enter(async () => (await auth())[action](email.trim(), password));
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <EmailField email={email} setEmail={setEmail} />
      <PasswordField
        label={t('account.password')}
        name="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <Button type="submit" value="login" size="lg" className="w-full">
        {t('login.signIn')}
      </Button>
      {canSignUp && (
        <Button type="submit" value="signup" size="lg" variant="outline" className="w-full">
          {t('login.signUp')}
        </Button>
      )}
      {canReset &&
        (resetSent ? (
          <p className="rounded-md bg-elevated px-3 py-2 text-sm" role="status">
            {t('login.resetSent')}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => void reset()}
            className="min-h-11 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {t('login.forgot')}
          </button>
        ))}
    </form>
  );
}

/**
 * Προπονήσεις που υπάρχουν ήδη σε αυτή τη συσκευή: είτε από τότε που η εφαρμογή
 * δούλευε χωρίς λογαριασμό, είτε από σύνδεση που έληξε.
 */
function LocalDataNote() {
  const { t } = useTranslation();
  const ready = useAppBootReady();
  const count = useLiveQuery(
    async () =>
      ready
        ? db.workouts
            .where('user_id')
            .equals(getCurrentUserId())
            .filter((w) => w.deleted_at == null)
            .count()
        : 0,
    [ready],
    0,
  );
  if (count === 0) return null;

  const ofAccount = isAccountProfile(getCurrentUserId());
  return (
    <section className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-4 text-sm">
      <p className="font-semibold">{t('login.localTitle', { count })}</p>
      <p className="text-muted-foreground">
        {t(ofAccount ? 'login.localSignedOut' : 'login.localGuest')}
      </p>
      {!ofAccount && (
        <Button size="sm" variant="outline" onClick={() => void downloadMyData()}>
          <Download className="h-4 w-4" aria-hidden />
          {t('login.localDownload')}
        </Button>
      )}
    </section>
  );
}
