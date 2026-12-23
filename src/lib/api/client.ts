/**
 * Anabasis API client — thin fetch wrapper πάνω στο server/API-CONTRACT.md.
 *
 * Base URL: VITE_API_BASE αν οριστεί (CI/deploy override)· αλλιώς '/api' στο
 * web app (same-origin πίσω από το Cloudflare tunnel) ή localhost:8121/api
 * μέσα στο Tauri desktop app (μιλάει κατευθείαν στον τοπικό server, όχι μέσω
 * webview origin).
 *
 * Το localStorage['anabasis.auth'] είναι η ΜΟΝΗ πηγή αλήθειας για το token —
 * ζει εδώ (όχι στο auth store) ώστε το fetch wrapper να μπορεί να διαβάσει/
 * καθαρίσει το token χωρίς κυκλικό import προς src/lib/api/auth.ts.
 */

import type {
  Account,
  AuthResponse,
  Me,
  SyncPullRequest,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  AdminUser,
  AdminStats,
  AuthSession,
  BillingConfig,
  BillingPlanId,
  AdminTableBreakdown,
  HealthResponse,
  OAuthProviders,
  SocialMe,
  FriendRow,
  SocialSearchResult,
  LeaderboardRow,
  PublicProfile,
  PublishStatsBody,
  ReportReason,
  AdminReport,
} from './types';

export * from './types';

const AUTH_STORAGE_KEY = 'anabasis.auth';

/** (CustomEvent<StoredAuth | null>) — login/signup/logout/expired-token. Το
 * auth store (src/lib/api/auth.ts) ακούει εδώ αντί να ξέρει για fetch/storage. */
export const AUTH_CHANGED_EVENT = 'anabasis:auth-changed';

export interface StoredAuth {
  token: string;
  account: Account | null;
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
    return raw ? (JSON.parse(raw) as StoredAuth) : null;
  } catch {
    return null;
  }
}

function writeStoredAuth(auth: StoredAuth | null): void {
  try {
    if (auth) safeLocalStorage()?.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    else safeLocalStorage()?.removeItem(AUTH_STORAGE_KEY);
  } catch {
    /* private mode — η session απλά δεν επιζεί reload */
  }
  globalThis.dispatchEvent?.(new CustomEvent(AUTH_CHANGED_EVENT, { detail: auth }));
}

/**
 * OAuth-fragment flow (src/lib/api/auth.ts initOAuthFragment) μόνο: γράφει το
 * token ΧΩΡΙΣ account και ΧΩΡΙΣ AUTH_CHANGED_EVENT — απλά ώστε το επόμενο
 * request() να στείλει το Authorization header για το /api/me fetch που θα
 * συμπληρώσει το account. `account: null` περνάει τον runtime-only έλεγχο του
 * request() (διαβάζει μόνο `stored?.token`)· το πλήρες StoredAuth γράφεται
 * στο completeOAuthLogin παρακάτω.
 */
export function setPendingOAuthToken(token: string): void {
  try {
    safeLocalStorage()?.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({ token, account: null }),
    );
  } catch {
    /* private mode */
  }
}

/** Refresh the cached account after `/api/me` (plan/role/password changes). */
export function updateStoredAccount(account: Account): void {
  const auth = readStoredAuth();
  if (auth) writeStoredAuth({ ...auth, account });
}

/** Ολοκληρώνει το OAuth-fragment flow: πλήρες StoredAuth + κανονικό
 * AUTH_CHANGED_EVENT — ίδιο exit point με login/signup. */
export function completeOAuthLogin(token: string, account: Account): void {
  writeStoredAuth({ token, account });
}

/** Καθαρίζει ένα ημιτελές OAuth token (π.χ. το /api/me μετά το redirect απέτυχε). */
export function clearPendingOAuthToken(): void {
  writeStoredAuth(null);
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

function resolveBaseUrl(): string {
  const fromEnv = import.meta.env.VITE_API_BASE as string | undefined;
  if (fromEnv) return fromEnv;
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  return isTauri ? 'http://localhost:8121/api' : '/api';
}

/** Τα social payloads επιστρέφουν API-relative avatar paths. Το <img> δεν
 * περνά από το fetch wrapper, οπότε το Tauri χρειάζεται τον πλήρη API origin. */
export function resolveAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^(?:https?:|data:|blob:)/i.test(path)) return path;
  const base = resolveBaseUrl();
  if (base.startsWith('http') && path.startsWith('/api/')) {
    return `${base.slice(0, -4)}${path}`;
  }
  return path;
}

/** Πλήρες URL για "Sign in with Google" — browser navigation
 * (`window.location.href = googleStart()`), ΟΧΙ fetch (302 redirect). */
export function googleStart(): string {
  return `${resolveBaseUrl()}/auth/oauth/google/start`;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** login/signup: ΜΗΝ καθαρίσεις αποθηκευμένη σύνδεση σε 401 — δεν υπάρχει
   * ήδη κάποια να ακυρωθεί, το 401 εδώ σημαίνει απλώς "λάθος κωδικός". */
  isAuthCall?: boolean;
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
  const stored = readStoredAuth();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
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
    // 401 = καθάρισε το session — ΕΚΤΟΣ αν είναι λάθος τρέχων κωδικός
    // (change_password επιστρέφει 401/bad_credentials· δεν πρέπει να σε βγάζει
    // έξω) ή αν είναι το ίδιο το login/signup (isAuthCall).
    if (res.status === 401 && !opts.isAuthCall && code !== 'bad_credentials') {
      writeStoredAuth(null);
    }
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  async signup(email: string, password: string): Promise<AuthResponse> {
    const res = await request<AuthResponse>('/auth/signup', {
      method: 'POST',
      body: { email, password },
      isAuthCall: true,
    });
    writeStoredAuth(res);
    return res;
  },

  async login(email: string, password: string): Promise<AuthResponse> {
    const res = await request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
      isAuthCall: true,
    });
    writeStoredAuth(res);
    return res;
  },

  async logout(): Promise<void> {
    try {
      await request('/auth/logout', { method: 'POST' });
    } finally {
      // τοπικό logout πάντα, ακόμα κι αν το δίκτυο/session-revoke απέτυχε
      writeStoredAuth(null);
    }
  },

  async deleteAccount(confirmEmail: string): Promise<void> {
    await request('/auth/delete_account', {
      method: 'POST',
      body: { confirm_email: confirmEmail },
    });
    writeStoredAuth(null);
  },

  me(): Promise<Me> {
    return request<Me>('/me');
  },

  changePassword(currentPassword: string, newPassword: string): Promise<void> {
    return request('/auth/change_password', {
      method: 'POST',
      body: { current_password: currentPassword, new_password: newPassword },
    });
  },

  setPassword(newPassword: string): Promise<void> {
    return request('/auth/set_password', {
      method: 'POST',
      body: { new_password: newPassword },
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

  async claimAdmin(code: string): Promise<void> {
    await request('/auth/claim_admin', { method: 'POST', body: { code } });
    // Ο ρόλος άλλαξε server-side — ενημέρωσε το cached account ώστε το UI
    // (badge, admin link) να αντιδράσει χωρίς logout/login.
    const auth = readStoredAuth();
    if (auth && auth.account) writeStoredAuth({ ...auth, account: { ...auth.account, role: 'admin' } });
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

  adminResetPassword(id: string): Promise<{ temp_password: string }> {
    return request(`/admin/users/${id}/reset_password`, { method: 'POST', body: {} });
  },

  adminCreateCompCode(
    days?: number,
    indefinite?: boolean,
  ): Promise<{
    id: string;
    code: string;
    code_prefix: string;
    days: number | null;
    indefinite: boolean;
    max_uses: number;
  }> {
    return request('/admin/comp_codes', {
      method: 'POST',
      body: { ...(days == null ? {} : { days }), ...(indefinite ? { indefinite: true } : {}) },
    });
  },

  adminSetPlan(
    id: string,
    plan: 'free' | 'pro',
    days?: number,
    indefinite?: boolean,
  ): Promise<{ plan: 'free' | 'pro'; plan_expires_at: string | null; plan_active: boolean }> {
    return request(`/admin/users/${id}/plan`, {
      method: 'POST',
      body: { plan, ...(days == null ? {} : { days }), ...(indefinite ? { indefinite: true } : {}) },
    });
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
    status: 'reviewed' | 'dismissed' = 'reviewed',
  ): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/admin/reports/${id}/review`, {
      method: 'POST',
      body: { status },
    });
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

  health(): Promise<HealthResponse> {
    return request<HealthResponse>('/health');
  },

  oauthProviders(): Promise<OAuthProviders> {
    return request<OAuthProviders>('/auth/oauth/providers');
  },

  /** Ζητά magic-link στο email. Ο server επιστρέφει πάντα {ok:true} όταν το
   * feature είναι ενεργό (no enumeration) — δεν αποκαλύπτει αν υπάρχει account. */
  magicRequest(email: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/auth/magic/request', {
      method: 'POST',
      body: { email },
    });
  },

  /** Password reset link: always ok for a configured mail server (no enumeration). */
  redeemCompCode(code: string): Promise<{
    ok: boolean;
    plan: 'free' | 'pro';
    plan_expires_at: string | null;
    plan_active: boolean;
  }> {
    return request('/auth/redeem_code', { method: 'POST', body: { code } });
  },

  passwordResetRequest(email: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/auth/password/reset/request', {
      method: 'POST',
      body: { email },
    });
  },

  /** Consume a single-use reset token and set a new password; no session issued. */
  passwordResetConsume(token: string, password: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/auth/password/reset/consume', {
      method: 'POST',
      body: { token, password },
    });
  },

  /** Εξαργυρώνει το token του magic-link → session (ίδιο AuthResponse & flow
   * με το password login: isAuthCall + writeStoredAuth). */
  async magicConsume(token: string): Promise<AuthResponse> {
    const res = await request<AuthResponse>('/auth/magic/consume', {
      method: 'POST',
      body: { token },
      isAuthCall: true,
    });
    writeStoredAuth(res);
    return res;
  },

  // ── Social ──────────────────────────────────────────────────────────────────
  socialMe(): Promise<SocialMe> {
    return request<SocialMe>('/social/me');
  },

  socialUpdateProfile(body: {
    username?: string;
    display_name?: string;
    avatar_url?: string | null;
    share_profile?: boolean;
  }): Promise<SocialMe> {
    return request<SocialMe>('/social/profile', { method: 'POST', body });
  },

  socialPublishStats(body: PublishStatsBody): Promise<unknown> {
    return request('/social/stats', { method: 'POST', body });
  },

  socialFriends(): Promise<FriendRow[]> {
    return request<FriendRow[]>('/social/friends');
  },

  socialRequests(): Promise<FriendRow[]> {
    return request<FriendRow[]>('/social/requests');
  },

  socialSearch(query: string): Promise<SocialSearchResult[]> {
    return request<SocialSearchResult[]>(`/social/search?q=${encodeURIComponent(query)}`);
  },

  socialSendRequest(username: string): Promise<{ status: string }> {
    return request('/social/requests', { method: 'POST', body: { username } });
  },

  socialReport(
    username: string,
    reason: ReportReason,
    note?: string,
  ): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/social/report', {
      method: 'POST',
      body: { username, reason, ...(note ? { note } : {}) },
    });
  },

  socialAccept(id: string): Promise<void> {
    return request(`/social/requests/${id}/accept`, { method: 'POST', body: {} });
  },

  socialRemove(id: string): Promise<void> {
    return request(`/social/friends/${id}/remove`, { method: 'POST', body: {} });
  },

  socialLeaderboard(
    scope: 'friends' | 'global',
    period: 'all' | 'week' = 'all',
  ): Promise<LeaderboardRow[]> {
    return request<LeaderboardRow[]>(`/social/leaderboard?scope=${scope}&period=${period}`);
  },

  socialPublicProfile(username: string): Promise<PublicProfile> {
    return request<PublicProfile>(`/social/user/${encodeURIComponent(username)}`);
  },

  /** Logged-out άνοιγμα invite link — μόνο ό,τι έχει `share_profile=1`. */
  socialPublicProfilePublic(username: string): Promise<PublicProfile> {
    return request<PublicProfile>(`/social/public/user/${encodeURIComponent(username)}`);
  },
};
