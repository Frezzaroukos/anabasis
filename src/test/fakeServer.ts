/**
 * Ψεύτικος server στη μνήμη για δοκιμές με ΠΟΛΛΕΣ συσκευές.
 *
 * Κρατά τους ίδιους κανόνες με το `server/src/sync.rs`: έλεγχος `user_id`, LWW
 * πάνω στο `updated_at` (ισοπαλία = δεν γράφεται), μονότονο `seq` ανά λογαριασμό,
 * tombstones που ταξιδεύουν σαν κανονικά rows. Έτσι ένα test μπορεί να «κλείσει»
 * μια συσκευή, να ανοίξει άλλη και να δει τι έμεινε πραγματικά στο cloud.
 */
import { vi } from 'vitest';
import type { Access, BillingConfig, SignInMethods } from '../lib/api/types';

type Row = Record<string, unknown> & { id: string; user_id: string; updated_at?: string };
interface Stored {
  tbl: string;
  row: Row;
  seq: number;
}
interface FakeAccount {
  id: string;
  email: string;
  seq: number;
  rows: Map<string, Stored>;
  access: Access;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export class FakeServer {
  readonly accounts = new Map<string, FakeAccount>();
  private readonly sessions = new Map<string, string>();
  private tokenCounter = 0;
  /** true = κάθε κλήση αποτυγχάνει σαν να μην υπάρχει δίκτυο. */
  offline = false;
  /** Πόσες γραμμές έστειλαν συνολικά οι συσκευές (όχι πόσες γράφτηκαν). */
  receivedRows = 0;
  /** Μέγεθος κάθε push, σε bytes. */
  readonly pushSizes: number[] = [];
  maxRowBytes = 64 * 1024;
  /** Πόσες γραμμές χωράει κάθε λογαριασμός. */
  maxRows = Infinity;
  /** Ο κωδικός που «στάλθηκε» με email σε κάθε διεύθυνση. */
  readonly codes = new Map<string, string>();
  methods: SignInMethods = { google: true, email_code: true, password_signup: false };
  billing: BillingConfig = billingConfig();
  /** Ποιος γύρισε μόλις από το Google (το cookie μίας χρήσης του πραγματικού server). */
  googleEmail: string | null = null;

  addAccount(id: string, email: string): FakeAccount {
    const access: Access = { allowed: true, level: 'lifetime', until: null };
    const account = { id, email, seq: 0, rows: new Map(), access };
    this.accounts.set(id, account);
    return account;
  }

  /** Σβήνει ο κανόνας του server: χωρίς πρόσβαση το push απαντά 402, το pull όχι. */
  setAccess(accountId: string, access: Access): void {
    this.accounts.get(accountId)!.access = access;
  }

  /** Ζωντανά rows ενός πίνακα στο cloud. */
  live(accountId: string, tbl: string): Row[] {
    return this.all(accountId, tbl).filter((r) => r.deleted_at == null);
  }

  all(accountId: string, tbl: string): Row[] {
    return [...this.accounts.get(accountId)!.rows.values()]
      .filter((s) => s.tbl === tbl)
      .map((s) => s.row);
  }

  /** Βάζει row κατευθείαν στο cloud (σαν να ήρθε από άλλη, παλιά συσκευή). */
  seed(accountId: string, tbl: string, row: Row): void {
    const acc = this.accounts.get(accountId)!;
    acc.seq += 1;
    acc.rows.set(`${tbl}/${row.id}`, { tbl, row, seq: acc.seq });
  }

  expireSessions(accountId: string): void {
    for (const [token, id] of this.sessions) if (id === accountId) this.sessions.delete(token);
  }

  private publicAccount(acc: FakeAccount) {
    return {
      id: acc.id,
      email: acc.email,
      role: 'user',
      created_at: '2026-01-01T00:00:00.000Z',
      last_sync_at: null,
      auth_provider: 'password',
      password_set: true,
      plan: 'free',
      plan_expires_at: null,
      plan_source: null,
      plan_active: false,
      has_billing: false,
      subscription: null,
      access: acc.access,
    };
  }

  private openSession(acc: FakeAccount, isNew: boolean): Response {
    const token = `tok-${++this.tokenCounter}`;
    this.sessions.set(token, acc.id);
    return json({ token, account: this.publicAccount(acc), is_new: isNew });
  }

  /** Είσοδος με επιβεβαιωμένο email: ο λογαριασμός φτιάχνεται αν δεν υπάρχει. */
  private enterByEmail(email: string): Response {
    const existing = [...this.accounts.values()].find((a) => a.email === email);
    return this.openSession(existing ?? this.addAccount(`acc-${email}`, email), !existing);
  }

  /** Μία κακή γραμμή απορρίπτει όλο το αίτημα, χωρίς να γραφτεί τίποτα. */
  private refuse(acc: FakeAccount, changes: { tbl: string; rows: Row[] }[]): Response | null {
    const rows = changes.flatMap(({ tbl, rows }) => rows.map((row) => ({ tbl, row })));
    if (rows.some(({ row }) => typeof row.id !== 'string')) {
      return json({ error: 'invalid_row', message: 'x' }, 400);
    }
    if (rows.some(({ row }) => JSON.stringify(row).length > this.maxRowBytes)) {
      return json({ error: 'row_too_large', message: 'x' }, 413);
    }
    const added = rows.filter(({ tbl, row }) => !acc.rows.has(`${tbl}/${row.id}`)).length;
    if (added > 0 && acc.rows.size + added > this.maxRows) {
      return json({ error: 'quota_exceeded', message: 'x' }, 413);
    }
    return null;
  }

  handle(url: string, init?: RequestInit): Response {
    if (this.offline) throw new TypeError('Failed to fetch');
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};

    if (url.includes('/auth/oauth/providers')) return json(this.methods);
    if (url.includes('/billing/config')) return json(this.billing);
    if (url.includes('/auth/email/start')) {
      this.codes.set(String(body.email), '123456');
      return json({ request_id: `ask-${String(body.email)}`, resend_in: 60 });
    }
    if (url.includes('/auth/email/verify')) {
      const email = String(body.email);
      if (body.request_id !== `ask-${email}`) {
        return json({ error: 'expired_code', message: 'x' }, 400);
      }
      if (this.codes.get(email) !== body.code) {
        return json({ error: 'wrong_code', message: 'x' }, 400);
      }
      this.codes.delete(email);
      return this.enterByEmail(email);
    }
    if (url.includes('/auth/oauth/exchange')) {
      const email = this.googleEmail;
      this.googleEmail = null;
      return email ? this.enterByEmail(email) : json({ error: 'invalid_state', message: 'x' }, 400);
    }
    if (url.includes('/auth/signup')) return this.enterByEmail(String(body.email));
    if (url.includes('/auth/login')) {
      const acc = [...this.accounts.values()].find((a) => a.email === body.email);
      if (!acc) return json({ error: 'bad_credentials', message: 'x' }, 401);
      return this.openSession(acc, false);
    }

    const token = ((init?.headers ?? {}) as Record<string, string>).Authorization?.slice(7) ?? '';
    const acc = this.accounts.get(this.sessions.get(token) ?? '');
    if (!acc) return json({ error: 'unauthorized', message: 'x' }, 401);

    if (url.includes('/auth/logout')) {
      this.sessions.delete(token);
      return json({});
    }
    if (url.includes('/auth/delete_account')) {
      if (body.confirm_email !== acc.email) {
        return json({ error: 'confirmation_mismatch', message: 'x' }, 400);
      }
      this.accounts.delete(acc.id);
      this.expireSessions(acc.id);
      return json({});
    }
    if (url.includes('/sync/push')) {
      if (!acc.access.allowed) return json({ error: 'plan_required', message: 'x' }, 402);
      this.pushSizes.push(String(init?.body).length);
      const refusal = this.refuse(acc, body.changes as { tbl: string; rows: Row[] }[]);
      if (refusal) return refusal;
      const nowMs = Date.now();
      for (const { tbl, rows } of body.changes as { tbl: string; rows: Row[] }[]) {
        this.receivedRows += rows.length;
        for (const row of rows) {
          if (row.user_id !== acc.id) return json({ error: 'wrong_user', message: tbl }, 400);
          const key = `${tbl}/${row.id}`;
          const incoming = Math.min(Date.parse(row.updated_at ?? '') || 0, nowMs);
          const existing = acc.rows.get(key);
          if (existing && incoming <= (Date.parse(existing.row.updated_at ?? '') || 0)) continue;
          acc.seq += 1;
          acc.rows.set(key, {
            tbl,
            row: { ...row, updated_at: new Date(incoming).toISOString() },
            seq: acc.seq,
          });
        }
      }
      return json({ cursor: acc.seq, reset_required: false });
    }
    if (url.includes('/sync/pull')) {
      const cursor = Number(body.cursor);
      const limit = Number(body.limit ?? 1000);
      const newer = [...acc.rows.values()]
        .filter((s) => s.seq > cursor)
        .sort((a, b) => a.seq - b.seq);
      const page = newer.slice(0, limit);
      const byTable = new Map<string, Row[]>();
      for (const s of page) byTable.set(s.tbl, [...(byTable.get(s.tbl) ?? []), s.row]);
      return json({
        changes: [...byTable].map(([tbl, rows]) => ({ tbl, rows })),
        cursor: page.at(-1)?.seq ?? cursor,
        has_more: newer.length > page.length,
        epoch: 'epoch-1',
        reset_required: false,
      });
    }
    if (url.includes('/me')) return json(this.publicAccount(acc));
    throw new Error(`unexpected fetch: ${url}`);
  }

  install(): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => this.handle(String(input), init)),
    );
  }
}

/** Τα πλάνα όπως τα δίνει ο server, με ενδεικτικές τιμές. */
export function billingConfig(founding: { remaining: number } = { remaining: 250 }): BillingConfig {
  const available = founding.remaining > 0;
  const plan = { currency: 'eur', remaining: null, available: true };
  return {
    enabled: true,
    opens_at: null,
    founding_limit: 250,
    trial_days: 14,
    plans: [
      { ...plan, id: 'monthly', kind: 'subscription', amount: 500 },
      { ...plan, id: 'yearly', kind: 'subscription', amount: 3000 },
      { ...plan, id: 'founding', kind: 'lifetime', amount: 4000, available, remaining: founding.remaining },
      { ...plan, id: 'standard', kind: 'lifetime', amount: 8000 },
    ],
  };
}

export function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
}
