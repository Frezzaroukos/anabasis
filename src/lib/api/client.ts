/**
 * Anabasis API client — λεπτό περίβλημα του fetch πάνω στο server/API-CONTRACT.md.
 *
 * Το localStorage['anabasis.auth'] είναι η ΜΟΝΗ πηγή αλήθειας για τη σύνδεση.
 * Ζει εδώ (όχι στο session store) ώστε το request() να τη διαβάζει και να την
 * καθαρίζει χωρίς κυκλικό import.
 */

import type {
  Account,
  AdminAccess,
  AdminCode,
  AdminReport,
  AdminStats,
  AdminTableBreakdown,
  AdminUser,
  AdminWithdrawal,
  AuthSession,
  BillingConfig,
  BillingPlanId,
  BlockedPerson,
  InvitePreview,
  KnownPerson,
  MyProfile,
  NewAdminCode,
  Offer,
  Person,
  ProfilePatch,
  Proof,
  PublishedStats,
  Purchase,
  ReportReason,
  SentCode,
  SignInMethods,
  SignInResponse,
  SyncPullRequest,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  WithdrawalReceipt,
} from './types';

import { IS_DEMO } from '../demo';

export * from './types';

export const AUTH_STORAGE_KEY = 'anabasis.auth';

/** Άλλαξε η αποθηκευμένη σύνδεση (είσοδος, έξοδος, λήξη, νέα στοιχεία). */
export const AUTH_CHANGED_EVENT = 'anabasis:auth-changed';

/** Ο server απάντησε 402: η πρόσβαση έληξε χωρίς να το ξέρει η συσκευή. */
export const PLAN_REQUIRED_EVENT = 'anabasis:plan-required';

export interface StoredAuth {
  token: string;
  account: Account;
}

function safeLocalStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // private mode / storage disabled
  }
}

export function readStoredAuth(): StoredAuth | null {
  try {
    const raw = safeLocalStorage()?.getItem(AUTH_STORAGE_KEY);
    const auth = raw ? (JSON.parse(raw) as Partial<StoredAuth>) : null;
    return auth?.token && auth.account ? (auth as StoredAuth) : null;
  } catch {
    return null;
  }
}

function storeAuth(auth: StoredAuth | null): void {
  try {
    if (auth) safeLocalStorage()?.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    else safeLocalStorage()?.removeItem(AUTH_STORAGE_KEY);
  } catch {
    /* private mode — η session απλά δεν επιζεί reload */
  }
}

/** Αποθηκεύει και ενημερώνει τη σελίδα που είναι ανοιχτή. */
function changeAuth(auth: StoredAuth | null): void {
  storeAuth(auth && { ...auth, account: { checked_at: Date.now(), ...auth.account } });
  globalThis.dispatchEvent?.(new Event(AUTH_CHANGED_EVENT));
}

/**
 * Σιωπηλά, γιατί αμέσως μετά φορτώνει νέα σελίδα: αλλιώς η τωρινή προλαβαίνει να στήνει
 * οθόνη σύνδεσης που κόβεται στη μέση.
 */
export function clearStoredAuth(): void {
  storeAuth(null);
}

/** Νέα στοιχεία λογαριασμού από τον server, με την ίδια σύνδεση. */
export function updateStoredAccount(account: Account): void {
  const auth = readStoredAuth();
  if (auth) changeAuth({ ...auth, account });
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Το αίτημα δεν έφτασε ή δεν απάντησε κανείς (offline, DNS, timeout). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('Network unavailable', { cause });
    this.name = 'NetworkError';
  }
}

/** Η εφαρμογή υπολογιστή (Tauri): τα αρχεία της είναι τοπικά, ο server όχι. */
export const IS_DESKTOP_APP = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function resolveBaseUrl(): string {
  const fromEnv = import.meta.env.VITE_API_BASE as string | undefined;
  if (fromEnv) return fromEnv;
  if (!IS_DESKTOP_APP) return '/api';
  return import.meta.env.DEV ? 'http://localhost:8121/api' : 'https://anabasis.axonos.dev/api';
}

/** Διεύθυνση εικόνας που έδωσε ο server. Στην εφαρμογή υπολογιστή θέλει και το domain. */
export function assetUrl(path: string): string {
  const base = resolveBaseUrl();
  const isOurs = base.startsWith('http') && path.startsWith('/api/');
  return isOurs ? `${base.slice(0, -'/api'.length)}${path}` : path;
}

/** Σύνδεση με Google: πλοήγηση της σελίδας, όχι fetch (ο server κάνει redirect). */
export function googleSignInUrl(): string {
  return `${resolveBaseUrl()}/auth/oauth/google/start`;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** Αίτημα εισόδου: το 401 σημαίνει «λάθος κωδικός», όχι «έληξε η σύνδεση». */
  isSignIn?: boolean;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
/** Το πρώτο sync ανεβάζει ή κατεβάζει ολόκληρο ιστορικό, ίσως από αργό δίκτυο. */
const SYNC_TIMEOUT_MS = 90_000;

/**
 * Κινητό που ξυπνά από ύπνο αφήνει καμιά φορά το αίτημα να κρέμεται για πάντα.
 * Χωρίς όριο, το sync θα περίμενε για πάντα και δεν θα ξαναδοκίμαζε.
 */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    throw new NetworkError(err);
  } finally {
    clearTimeout(timer);
  }
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  if (IS_DEMO) {
    const { answerDemo } = await import('@/features/demo/api');
    return answerDemo(path, opts.method ?? 'GET') as T;
  }
  const stored = readStoredAuth();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    // Σε αυτή τη γλώσσα γράφει ο server όσα email δεν τα ζήτησε ο χρήστης εκείνη τη στιγμή.
    'Accept-Language': document.documentElement.lang === 'el' ? 'el' : 'en',
  };
  if (stored?.token) headers.Authorization = `Bearer ${stored.token}`;

  const res = await fetchWithTimeout(
    `${resolveBaseUrl()}${path}`,
    {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    },
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  if (!res.ok) {
    let code = 'unknown_error';
    let message = res.statusText;
    try {
      const errBody = (await res.json()) as { error?: string; message?: string };
      if (errBody.error) code = errBody.error;
      if (errBody.message) message = errBody.message;
    } catch {
      /* κενό/μη-JSON σώμα σφάλματος */
    }
    // Έληξε η σύνδεση ΑΥΤΟΥ του αιτήματος· αν στο μεταξύ μπήκε νέα, μένει.
    if (
      res.status === 401 &&
      !opts.isSignIn &&
      stored &&
      readStoredAuth()?.token === stored.token
    ) {
      changeAuth(null);
    }
    if (code === 'plan_required') globalThis.dispatchEvent?.(new Event(PLAN_REQUIRED_EVENT));
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Όλοι οι τρόποι εισόδου καταλήγουν εδώ: ίδια απάντηση, ίδια αποθήκευση. */
async function signIn(path: string, body: unknown): Promise<SignInResponse> {
  const res = await request<SignInResponse>(path, { method: 'POST', body, isSignIn: true });
  changeAuth({ token: res.token, account: res.account });
  return res;
}

export const api = {
  signInMethods(): Promise<SignInMethods> {
    return request<SignInMethods>('/auth/oauth/providers');
  },

  /** Στέλνει εξαψήφιο κωδικό. */
  emailStart(email: string, lang: string): Promise<SentCode> {
    return request('/auth/email/start', { method: 'POST', body: { email, lang } });
  },

  emailVerify(email: string, code: string, requestId: string): Promise<SignInResponse> {
    return signIn('/auth/email/verify', { email, code, request_id: requestId });
  },

  /** Μετά το Google: το cookie μίας χρήσης γίνεται σύνδεση. */
  googleExchange(): Promise<SignInResponse> {
    return signIn('/auth/oauth/exchange', {});
  },

  login(email: string, password: string): Promise<SignInResponse> {
    return signIn('/auth/login', { email, password });
  },

  signup(email: string, password: string): Promise<SignInResponse> {
    return signIn('/auth/signup', { email, password });
  },

  /** Ακυρώνει τη σύνδεση στον server. Τη συσκευή την αδειάζει το auth.ts. */
  logout(): Promise<void> {
    return request('/auth/logout', { method: 'POST' });
  },

  deleteAccount(confirmEmail: string, proof: Proof): Promise<void> {
    return request('/auth/delete_account', {
      method: 'POST',
      body: { confirm_email: confirmEmail, proof },
    });
  },

  /** Κωδικός στο email του λογαριασμού, για όποιον δεν έχει ή δεν θυμάται κωδικό πρόσβασης. */
  confirmStart(): Promise<SentCode> {
    return request('/auth/confirm/start', { method: 'POST' });
  },

  me(): Promise<Account> {
    return request<Account>('/me');
  },

  changePassword(currentPassword: string, newPassword: string): Promise<void> {
    return request('/auth/change_password', {
      method: 'POST',
      body: { current_password: currentPassword, new_password: newPassword },
    });
  },

  /** Κωδικός στη νέα διεύθυνση. */
  changeEmailStart(email: string, proof: Proof, lang: string): Promise<SentCode> {
    return request('/auth/email/change/start', { method: 'POST', body: { email, proof, lang } });
  },

  changeEmailVerify(email: string, code: string, requestId: string): Promise<Account> {
    return request<Account>('/auth/email/change/verify', {
      method: 'POST',
      body: { email, code, request_id: requestId },
    });
  },

  setPassword(newPassword: string, proof: Proof): Promise<void> {
    return request('/auth/set_password', {
      method: 'POST',
      body: { new_password: newPassword, proof },
    });
  },

  sessions(): Promise<AuthSession[]> {
    return request<AuthSession[]>('/auth/sessions');
  },

  revokeSession(id: string): Promise<void> {
    return request(`/auth/sessions/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      body: {},
    });
  },

  logoutOthers(): Promise<{ revoked: number }> {
    return request<{ revoked: number }>('/auth/logout_others', {
      method: 'POST',
      body: {},
    });
  },

  syncPush(body: SyncPushRequest): Promise<SyncPushResponse> {
    return request<SyncPushResponse>('/sync/push', {
      method: 'POST',
      body,
      timeoutMs: SYNC_TIMEOUT_MS,
    });
  },

  syncPull(body: SyncPullRequest): Promise<SyncPullResponse> {
    return request<SyncPullResponse>('/sync/pull', {
      method: 'POST',
      body,
      timeoutMs: SYNC_TIMEOUT_MS,
    });
  },

  adminListUsers(): Promise<AdminUser[]> {
    return request<AdminUser[]>('/admin/users');
  },

  adminSetDisabled(id: string, disabled: boolean): Promise<void> {
    return request(`/admin/users/${id}/disable`, { method: 'POST', body: { disabled } });
  },

  /** Για όποιον έχασε το παλιό του email: ο ίδιος δεν μπορεί να το αλλάξει. */
  adminSetEmail(id: string, email: string): Promise<{ email: string }> {
    return request(`/admin/users/${id}/email`, { method: 'POST', body: { email } });
  },

  adminResetPassword(id: string): Promise<{ temp_password: string }> {
    return request(`/admin/users/${id}/reset_password`, { method: 'POST', body: {} });
  },

  adminCodes(): Promise<AdminCode[]> {
    return request('/admin/codes');
  },

  adminCreateCode(body: NewAdminCode): Promise<AdminCode & { code: string }> {
    return request('/admin/codes', { method: 'POST', body });
  },

  adminRevokeCode(id: string): Promise<{ ok: boolean }> {
    return request(`/admin/codes/${id}/revoke`, { method: 'POST' });
  },

  adminSetPlan(id: string, body: AdminAccess): Promise<unknown> {
    return request(`/admin/users/${id}/plan`, { method: 'POST', body });
  },

  /** Ανάλυση των sync_rows ενός λογαριασμού ανά πίνακα — lazy, μόνο όταν ο
   * admin ανοίξει τη λεπτομέρεια του χρήστη. */
  adminUserRows(id: string): Promise<AdminTableBreakdown[]> {
    return request<AdminTableBreakdown[]>(`/admin/users/${id}/rows`);
  },

  adminStats(): Promise<AdminStats> {
    return request<AdminStats>('/admin/stats');
  },

  /** Manual moderation queue — δεν υπάρχει automated moderation. */
  adminReports(
    status?: 'open' | 'reviewed' | 'dismissed',
  ): Promise<AdminReport[]> {
    const query = status ? `?status=${status}` : '';
    return request<AdminReport[]>(`/admin/reports${query}`);
  },

  /** Σημάνει μια αναφορά ως ελεγμένη/απορριφθείσα. Idempotent. */
  adminReviewReport(
    id: string,
    status: 'reviewed' | 'dismissed',
    clearProfile = false,
  ): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/admin/reports/${id}/review`, {
      method: 'POST',
      body: { status, clear_profile: clearProfile },
    });
  },

  agree(terms: string): Promise<Account> {
    return request<Account>('/auth/agree', { method: 'POST', body: { terms } });
  },

  billingConfig(): Promise<BillingConfig> {
    return request<BillingConfig>('/billing/config');
  },

  billingCheckout(plan?: BillingPlanId): Promise<{ url: string }> {
    return request<{ url: string }>('/billing/checkout', {
      method: 'POST',
      body: plan ? { plan } : {},
    });
  },

  billingPortal(): Promise<{ url: string }> {
    return request<{ url: string }>('/billing/portal', { method: 'POST' });
  },

  /** Δήλωση υπαναχώρησης· δουλεύει και χωρίς σύνδεση. */
  withdraw(body: {
    name: string;
    email: string;
    plan: Purchase;
    lang: string;
  }): Promise<WithdrawalReceipt> {
    return request<WithdrawalReceipt>('/billing/withdrawal', { method: 'POST', body });
  },

  adminWithdrawals(): Promise<AdminWithdrawal[]> {
    return request<AdminWithdrawal[]>('/admin/withdrawals');
  },

  adminWithdrawalDone(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/admin/withdrawals/${id}/done`, { method: 'POST' });
  },

  /** Τι δίνει ένας κωδικός, πριν συνδεθεί κανείς. */
  codeOffer(code: string): Promise<Offer> {
    return request(`/auth/codes/${encodeURIComponent(code)}`);
  },

  /** Κωδικός του διαχειριστή → τα νέα στοιχεία του λογαριασμού. */
  redeemCode(code: string): Promise<Account> {
    return request<Account>('/auth/redeem_code', { method: 'POST', body: { code } });
  },

  /** Πάντα ok όταν ο server στέλνει email: δεν λέει αν υπάρχει λογαριασμός. */
  passwordResetRequest(email: string, lang: string): Promise<void> {
    return request('/auth/password/reset/request', { method: 'POST', body: { email, lang } });
  },

  /** Consume a single-use reset token and set a new password; no session issued. */
  passwordResetConsume(token: string, password: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/auth/password/reset/consume', {
      method: 'POST',
      body: { token, password },
    });
  },

  // ── Προφίλ και φίλοι ────────────────────────────────────────────────────────

  myProfile(): Promise<MyProfile> {
    return request<MyProfile>('/social/me');
  },

  updateProfile(patch: ProfilePatch): Promise<MyProfile> {
    return request<MyProfile>('/social/profile', { method: 'POST', body: patch });
  },

  publishStats(stats: PublishedStats): Promise<unknown> {
    return request('/social/stats', { method: 'POST', body: stats });
  },

  /** Φίλοι και εκκρεμή αιτήματα μαζί· τα ξεχωρίζει το `friendship`. */
  friends(): Promise<KnownPerson[]> {
    return request<KnownPerson[]>('/social/friends');
  },

  searchPeople(query: string): Promise<KnownPerson[]> {
    return request<KnownPerson[]>(`/social/search?q=${encodeURIComponent(query)}`);
  },

  person(username: string): Promise<Person> {
    return request<Person>(`/social/user/${encodeURIComponent(username)}`);
  },

  /** Χωρίς σύνδεση: μόνο όσα προφίλ είναι ανοιχτά σε όλους. */
  publicPerson(username: string): Promise<Person> {
    return request<Person>(`/social/public/user/${encodeURIComponent(username)}`);
  },

  askFriend(username: string): Promise<{ status: 'pending' | 'accepted' }> {
    return request('/social/requests', { method: 'POST', body: { username } });
  },

  acceptFriend(id: string): Promise<void> {
    return request(`/social/requests/${id}/accept`, { method: 'POST', body: {} });
  },

  /** Απόρριψη, ακύρωση αιτήματος ή διαγραφή φίλου. */
  removeFriend(id: string): Promise<void> {
    return request(`/social/friends/${id}/remove`, { method: 'POST', body: {} });
  },

  myInvite(): Promise<{ token: string }> {
    return request('/social/invite');
  },

  resetInvite(): Promise<{ token: string }> {
    return request('/social/invite/reset', { method: 'POST', body: {} });
  },

  invitePreview(token: string): Promise<InvitePreview> {
    return request<InvitePreview>(`/social/public/invite/${encodeURIComponent(token)}`);
  },

  acceptInvite(token: string): Promise<void> {
    return request(`/social/invite/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      body: {},
    });
  },

  blockedPeople(): Promise<BlockedPerson[]> {
    return request<BlockedPerson[]>('/social/blocks');
  },

  block(id: string): Promise<void> {
    return request(`/social/blocks/${id}`, { method: 'POST', body: {} });
  },

  unblock(id: string): Promise<void> {
    return request(`/social/blocks/${id}/remove`, { method: 'POST', body: {} });
  },

  report(id: string, reason: ReportReason, note: string): Promise<void> {
    return request('/social/report', { method: 'POST', body: { account_id: id, reason, note } });
  },
};
