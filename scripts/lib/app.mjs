/**
 * Κοινά για όσα scripts ανοίγουν την εφαρμογή σε πραγματικό browser: προσωρινό
 * build σε ελεύθερη θύρα και ένας συνδεδεμένος λογαριασμός, γιατί χωρίς σύνδεση η
 * εφαρμογή δεν ανοίγει. Κάθε κλήση στο /api απαντιέται εδώ· τίποτα δεν φτάνει σε
 * πραγματικό server.
 */
import { resolve } from 'node:path';
import * as playwright from 'playwright';
import { build, preview } from 'vite';

export const ROOT = resolve(import.meta.dirname, '../..');
export const USER_ID = '00000000-0000-4000-8000-000000000001';

/** Το iPhone τρέχει μόνο WebKit: ό,τι ελέγχεται σε έναν browser, ελέγχεται και εκεί. */
export const BROWSER = process.env.E2E_BROWSER ?? 'chromium';

const ACCOUNT = {
  id: USER_ID,
  email: 'demo@example.com',
  role: 'user',
  created_at: '2026-01-01T00:00:00.000Z',
  last_sync_at: null,
  auth_provider: 'email',
  password_set: false,
  plan: 'pro',
  plan_expires_at: null,
  plan_source: 'stripe',
  plan_active: true,
  has_billing: false,
  subscription: null,
  access: { allowed: true, level: 'lifetime', until: null },
};

/** Τα πλάνα όπως τα δίνει ο server με τις προεπιλεγμένες τιμές. */
export const BILLING_CONFIG = {
  enabled: true,
  price_label: '€10.99/month',
  days: 60,
  founding_limit: 250,
  trial_days: 14,
  plans: [
    { id: 'monthly', kind: 'subscription', price_label: '€10.99/month', amount: 1099, currency: 'eur', days: null, available: true, remaining: null },
    { id: 'founding', kind: 'lifetime', price_label: '€49.99 once', amount: 4999, currency: 'eur', days: null, available: true, remaining: 250 },
    { id: 'standard', kind: 'lifetime', price_label: '€99.99 once', amount: 9999, currency: 'eur', days: null, available: true, remaining: null },
  ],
};

const REPLIES = {
  '/api/me': ACCOUNT,
  '/api/sync/pull': { changes: [], cursor: 0, has_more: false, epoch: 'demo' },
  '/api/sync/push': { cursor: 0 },
  '/api/social/me': {
    username: null,
    display_name: null,
    share_profile: false,
    friends_count: 0,
    incoming_count: 0,
    outgoing_count: 0,
    has_stats: false,
  },
  '/api/social/stats': { ok: true },
  '/api/social/friends': [],
  '/api/social/requests': [],
  '/api/social/leaderboard': [],
  '/api/auth/sessions': [
    {
      id: 'demo',
      created_at: '2026-01-05T09:00:00Z',
      last_used_at: '2026-01-05T09:00:00Z',
      expires_at: '2099-01-01T00:00:00Z',
      user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      current: true,
    },
  ],
  '/api/auth/oauth/providers': { google: true, email_code: true, password_signup: false },
  '/api/billing/config': BILLING_CONFIG,
};

/**
 * Χτίζει και σερβίρει τον φάκελο· γυρίζει { url, close }. Με E2E_DIST σερβίρει ένα
 * έτοιμο build, ώστε πολλοί browsers να τρέχουν μαζί πάνω στο ίδιο. `api`: πού
 * πηγαίνουν οι κλήσεις στο /api· χωρίς αυτό, πουθενά.
 */
export async function serveApp(folder, { api } = {}) {
  const ready = process.env.E2E_DIST;
  const outDir = ready ?? folder;
  const options = { root: ROOT, logLevel: 'warn', build: { outDir, emptyOutDir: true } };
  if (!ready) {
    console.log(`building ${outDir} …`);
    await build(options);
  }
  // Πάντα ρητό proxy: αλλιώς το preview παίρνει του dev server, που δείχνει στο ζωντανό API.
  const proxy = api ? { '/api': api } : {};
  const server = await preview({ ...options, preview: { host: '127.0.0.1', port: 0, proxy } });
  return {
    url: `http://127.0.0.1:${server.httpServer.address().port}`,
    close: () => server.close(),
  };
}

/** Ίδιες συνθήκες για κάθε συσκευή των e2e· οι ώρες των δοκιμών είναι ώρες Ελλάδας. */
export function device(width, height) {
  return {
    viewport: { width, height },
    locale: 'en-US',
    timezoneId: 'Europe/Athens',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  };
}

/** Μαζεύει κάθε λάθος της σελίδας. `ignore`: μηνύματα που περιμένουμε. */
export function collectErrors(page, ignore = () => false) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !ignore(message.text())) {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', ({ message }) => {
    if (!ignore(message)) errors.push(`pageerror: ${message}`);
  });
  return errors;
}

/** Η `language` είναι του ίδιου του browser: από εκεί παίρνουν μορφή τα πεδία ημερομηνίας. */
export async function launchBrowser(language = 'en') {
  const env = { ...process.env, LANGUAGE: language };
  try {
    return await playwright[BROWSER].launch({ env });
  } catch (error) {
    if (BROWSER !== 'chromium') throw error;
    return playwright.chromium.launch({ env, executablePath: '/usr/bin/brave' });
  }
}

/**
 * `rows`: ό,τι έχει ήδη ο λογαριασμός στο cloud, { πίνακας: γραμμές }.
 * `offline`: ο server δεν απαντά ποτέ, όπως σε γυμναστήριο χωρίς σήμα.
 */
export async function signIn(context, { language = 'en', rows = {}, offline = false } = {}) {
  // Μια χαμένη ετικέτα φαίνεται σε δευτερόλεπτα, όχι μετά από μισό λεπτό ανά βήμα.
  context.setDefaultTimeout(10_000);
  const replies = {
    ...REPLIES,
    '/api/sync/pull': {
      ...REPLIES['/api/sync/pull'],
      changes: Object.entries(rows).map(([tbl, tableRows]) => ({ tbl, rows: tableRows })),
    },
  };
  await context.route(
    ({ pathname }) => pathname.startsWith('/api/'),
    (route) => {
      const { pathname } = new URL(route.request().url());
      if (offline) return route.abort('internetdisconnected');
      if (pathname in replies) return route.fulfill({ json: replies[pathname] });
      return route.fulfill({ status: 404, json: { error: 'not_found', message: pathname } });
    },
  );
  // Ο Firefox καμιά φορά δεν αναφέρει ότι τελείωσε το εικονίδιο της καρτέλας, και το «networkidle» δεν
  // έρχεται ποτέ (2 στις 64 φορτώσεις). Καμία ροή δεν το κοιτάζει.
  if (BROWSER === 'firefox') await context.route('**/favicon.svg*', (route) => route.abort());
  await context.addInitScript(
    ({ account, language }) => {
      localStorage.setItem('anabasis.auth', JSON.stringify({ token: 'demo', account }));
      localStorage.setItem('anabasis.activeProfile', account.id);
      localStorage.setItem('anabasis.onboarded', '1');
      localStorage.setItem('anabasis.safety.ack', '1');
      localStorage.setItem('sa.lang', language);
    },
    { account: ACCOUNT, language },
  );
}

export async function checkOverflow(page, label) {
  const { widest, viewport } = await page.evaluate(() => ({
    widest: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    viewport: window.innerWidth,
  }));
  if (widest > viewport + 1) {
    throw new Error(`${label}: horizontal overflow ${widest}px > viewport ${viewport}px`);
  }
}

/**
 * Το παράθυρο που μόλις έκλεισε κάνει ένα βήμα πίσω στο ιστορικό (useOverlay)· αν μια φόρτωση
 * ξεκινήσει πριν από αυτό, ο browser την ακυρώνει.
 */
const windowsClosed = (page) => page.waitForFunction(() => !history.state?.overlay);

export async function visit(page, url) {
  await windowsClosed(page);
  await page.goto(url, { waitUntil: 'networkidle' });
}

export async function reload(page) {
  await windowsClosed(page);
  await page.reload({ waitUntil: 'networkidle' });
}
