/**
 * Κοινά για όσα scripts ανοίγουν την εφαρμογή σε πραγματικό browser: προσωρινό
 * build σε ελεύθερη θύρα και ένας συνδεδεμένος λογαριασμός, γιατί χωρίς σύνδεση η
 * εφαρμογή δεν ανοίγει. Κάθε κλήση στο /api απαντιέται εδώ· τίποτα δεν φτάνει σε
 * πραγματικό server.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import { resolve } from 'node:path';
import * as playwright from 'playwright';
import { build } from 'vite';
import { USER_ID } from '../../src/features/demo/rows.ts';

export { USER_ID };
export const ROOT = resolve(import.meta.dirname, '../..');

/** Το iPhone τρέχει μόνο WebKit: ό,τι ελέγχεται σε έναν browser, ελέγχεται και εκεί. */
export const BROWSER = process.env.E2E_BROWSER ?? 'chromium';

const ACCOUNT = {
  id: USER_ID,
  email: 'demo@example.com',
  username: null,
  display_name: null,
  avatar_url: null,
  friend_requests: 0,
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
  opens_at: null,
  founding_limit: 250,
  trial_days: 14,
  plans: [
    { id: 'monthly', kind: 'subscription', amount: 499, currency: 'eur', available: true, remaining: null },
    { id: 'yearly', kind: 'subscription', amount: 2999, currency: 'eur', available: true, remaining: null },
    { id: 'founding', kind: 'lifetime', amount: 4999, currency: 'eur', available: true, remaining: 250 },
    { id: 'standard', kind: 'lifetime', amount: 9999, currency: 'eur', available: true, remaining: null },
  ],
};

const REPLIES = {
  '/api/me': ACCOUNT,
  '/api/sync/pull': { changes: [], cursor: 0, has_more: false, epoch: 'demo' },
  '/api/sync/push': { cursor: 0 },
  '/api/social/me': {
    username: null,
    display_name: null,
    avatar_url: null,
    bio: null,
    share_profile: false,
    friends_count: 0,
    incoming_count: 0,
    outgoing_count: 0,
    moderation: null,
  },
  '/api/social/stats': { altitude_m: 0 },
  '/api/social/friends': [],
  '/api/social/blocks': [],
  '/api/social/invite': { token: 'demo-invite' },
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

/** Ο server της παραγωγής, σε ελεύθερη θύρα και σε άλλον φάκελο. */
const SERVE_FILES = `
import sys
from functools import partial
from serve import Handler, Server
server = Server(("127.0.0.1", 0), partial(Handler, directory=sys.argv[1]))
print(server.server_port, flush=True)
server.serve_forever()
`;

/**
 * Χτίζει τον φάκελο και τον σερβίρει όπως στην παραγωγή: τα αρχεία από το serve.py, και
 * μπροστά κάτι που στέλνει το /api στον `api`, όπως το tunnel (χωρίς `api`, πουθενά).
 * Με E2E_DIST σερβίρει ένα έτοιμο build, ώστε πολλοί browsers να τρέχουν μαζί στο ίδιο.
 * `setOnline(false)`: καμία σύνδεση δεν περνά, ούτε από τον service worker.
 */
export async function serveApp(folder, { api } = {}) {
  const outDir = resolve(ROOT, process.env.E2E_DIST ?? folder);
  if (!process.env.E2E_DIST) {
    console.log(`building ${outDir} …`);
    await build({ root: ROOT, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  }
  const files = spawn('python3', ['-B', '-c', SERVE_FILES, outDir], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [port] = await once(files.stdout, 'data');
  const filesUrl = `http://127.0.0.1:${String(port).trim()}`;

  let online = true;
  const front = createServer((incoming, outgoing) => {
    const target = incoming.url.startsWith('/api/') ? api : filesUrl;
    if (!online) return incoming.destroy();
    if (!target) return outgoing.writeHead(404).end();
    const { method, headers } = incoming;
    const forward = httpRequest(`${target}${incoming.url}`, { method, headers }, (reply) => {
      outgoing.writeHead(reply.statusCode, reply.headers);
      reply.pipe(outgoing);
    });
    forward.on('error', () => outgoing.destroy());
    incoming.pipe(forward);
  });
  front.listen(0, '127.0.0.1');
  await once(front, 'listening');
  return {
    url: `http://127.0.0.1:${front.address().port}`,
    setOnline: (value) => {
      online = value;
    },
    close: () => {
      files.kill('SIGTERM');
      front.close();
      front.closeAllConnections();
    },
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
/** Firefox: η σελίδα άλλαξε πριν τελειώσει η γραμματοσειρά (NS_BINDING_ABORTED). */
const isAbortedFont = (text) =>
  text.includes('downloadable font: download failed') && text.includes('status=2152398850');

export function collectErrors(page, ignored = () => false) {
  const ignore = (text) => isAbortedFont(text) || ignored(text);
  const errors = [];
  page.on('console', async (message) => {
    if (message.type() !== 'error' || ignore(message.text())) return;
    const at = errors.push(`console: ${message.text()}`) - 1;
    // Ο Firefox γράφει «JSHandle@object» αντί για το σφάλμα. Αν η σελίδα έφυγε ήδη, μένει έτσι.
    const parts = await Promise.all(
      message.args().map((arg) => arg.evaluate((value) => String(value)).catch(() => null)),
    );
    if (parts.length > 0 && parts.every(Boolean)) errors[at] = `console: ${parts.join(' ')}`;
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
 * `account`: όσα πεδία διαφέρουν. `answers`: άλλες απαντήσεις, { διαδρομή: json }.
 */
export async function signIn(
  context,
  { language = 'en', rows = {}, offline = false, account = {}, answers = {} } = {},
) {
  // Μια χαμένη ετικέτα φαίνεται σε δευτερόλεπτα, όχι μετά από μισό λεπτό ανά βήμα.
  context.setDefaultTimeout(10_000);
  const signedIn = { ...ACCOUNT, ...account };
  const replies = {
    ...REPLIES,
    '/api/me': signedIn,
    '/api/sync/pull': {
      ...REPLIES['/api/sync/pull'],
      changes: Object.entries(rows).map(([tbl, tableRows]) => ({ tbl, rows: tableRows })),
    },
    ...answers,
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
    { account: signedIn, language },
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
