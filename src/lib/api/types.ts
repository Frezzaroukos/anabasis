/**
 * Anabasis API — οι τύποι του συμβολαίου (server/API-CONTRACT.md).
 */

export type AccountRole = 'user' | 'admin';

export type AccessLevel = 'open' | 'admin' | 'lifetime' | 'pro' | 'trial' | 'expired';

/** Η απόφαση του server για το αν ο λογαριασμός χρησιμοποιεί την εφαρμογή. */
export interface Access {
  allowed: boolean;
  level: AccessLevel;
  /** Πότε τελειώνει (ή τελείωσε)· null = δεν τελειώνει. */
  until: string | null;
  /** Τη χάρισε ο διαχειριστής, δεν την πλήρωσε ο ίδιος. */
  gift?: boolean;
}

export interface Subscription {
  plan: 'monthly' | 'yearly';
  status: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
}

export interface Account {
  id: string;
  email: string;
  username?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
  /** Αιτήματα φιλίας που περιμένουν απάντηση. */
  friend_requests?: number;
  role: AccountRole;
  created_at: string;
  last_sync_at?: string | null;
  auth_provider: string | null;
  password_set: boolean;
  plan: 'free' | 'pro';
  plan_expires_at: string | null;
  /** Πού οφείλεται το plan: stripe / admin / refund / null. */
  plan_source?: string | null;
  plan_active: boolean;
  /** Λείπει μόνο από σύνδεση που αποθηκεύτηκε πριν υπάρξει το πεδίο. */
  access?: Access;
  /** Η ώρα του server όταν έδωσε αυτή την απάντηση. */
  server_time?: string;
  /** Η ώρα της συσκευής όταν την πήρε. Το γράφει ο client. */
  checked_at?: number;
  subscription?: Subscription | null;
  /** Υπάρχει πελάτης στο Stripe, άρα και σελίδα διαχείρισης πληρωμών. */
  has_billing?: boolean;
  /** Έκπτωση από κωδικό, για την επόμενη αγορά. */
  discount?: Discount | null;
  /** Πότε δήλωσε ότι είναι 16 και πάνω και δέχτηκε τους Όρους. `null` = δεν τον ρωτήσαμε ακόμα. */
  agreed_at?: string | null;
}

export interface Discount {
  percent: number;
  every_payment: boolean;
}

/** Τι δίνει ένας κωδικός του διαχειριστή. */
export type Offer =
  | { kind: 'days'; days: number }
  /** Ως και αυτή τη μέρα· `YYYY-MM-DD` όταν τον φτιάχνεις, στιγμή όταν τον διαβάζεις. */
  | { kind: 'until'; until: string }
  | { kind: 'open' }
  | ({ kind: 'discount' } & Discount);

export interface AdminCode {
  id: string;
  /** Η αρχή του· ολόκληρος φαίνεται μόνο τη στιγμή που φτιάχνεται. */
  prefix: string;
  offer: Offer;
  note: string;
  redeem_by: string | null;
  max_uses: number;
  uses: number;
  created_at: string;
  revoked: boolean;
  /** Μπορεί ακόμα να τον χρησιμοποιήσει κάποιος. */
  live: boolean;
  used_by: { account_id: string; email: string; used_at: string; spent: boolean }[];
}

export interface NewAdminCode {
  offer: Offer;
  note?: string;
  max_uses?: number;
  redeem_by?: string;
}

/** Δωρεάν πρόσβαση από τον διαχειριστή σε έναν λογαριασμό. */
export type AdminAccess =
  | { plan: 'free' }
  | { plan: 'pro'; days: number }
  | { plan: 'pro'; until: string }
  | { plan: 'pro'; indefinite: true };

export interface SignInResponse {
  token: string;
  account: Account;
  /** Ο λογαριασμός δημιουργήθηκε μόλις τώρα. */
  is_new: boolean;
}

export type BillingPlanId = 'monthly' | 'yearly' | 'founding' | 'standard';

export interface BillingPlan {
  id: BillingPlanId;
  kind: 'subscription' | 'lifetime';
  /** Σε λεπτά. */
  amount: number;
  currency: string;
  available: boolean;
  remaining: number | null;
}

export interface BillingConfig {
  /** Μπορεί να αγοράσει κάποιος τώρα. */
  enabled: boolean;
  /** Πότε ανοίγουν οι συνδρομές· `null` = είναι ανοιχτές ή δεν έχει οριστεί. */
  opens_at: string | null;
  founding_limit: number;
  /** Μέρες δωρεάν δοκιμής για νέο λογαριασμό· 0 = καμία. */
  trial_days: number;
  plans: BillingPlan[];
  /** `null` = δεν έχουν γραφτεί τα στοιχεία, άρα δεν πουλάμε. */
  seller?: Seller | null;
}

/** Ποιος πουλά: μπαίνει στις ρυθμίσεις του server μετά την έναρξη της επιχείρησης. */
export interface Seller {
  name: string;
  address: string;
  phone: string;
  vat: string;
  gemi: string;
}

/** Κωδικός που στάλθηκε σε email. Το `request_id` τον συνοδεύει: τον δοκιμάζει μόνο όποιος τον ζήτησε. */
export interface SentCode {
  request_id: string;
  /** Δευτερόλεπτα ως τον επόμενο. */
  resend_in: number;
}

/** Ότι είσαι ο κάτοχος: ο κωδικός πρόσβασης, ή κωδικός που πήγε στο email του λογαριασμού. */
export type Proof = { password: string } | { code: string; request_id: string };

/** GET /api/auth/sessions — μία ενεργή συσκευή, χωρίς token/hash. */
export interface AuthSession {
  id: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
  user_agent: string | null;
  current: boolean;
}

/** Μία γραμμή sync — ελεύθερο JSON, ο server δεν καταλαβαίνει το schema. */
export interface SyncChange {
  tbl: string;
  rows: unknown[];
}

export interface SyncPushRequest {
  changes: SyncChange[];
  /** Ο pull cursor της συσκευής τη στιγμή του push. Ο server το συγκρίνει με το
   * gc_floor: αν είναι πίσω, απορρίπτει το push (reset_required) αντί να
   * αναστήσει edited ghost. Παραλείπεται σε cursor 0 (φρέσκια/fullResync). */
  cursor?: number;
}

export interface SyncPushResponse {
  cursor: number;
  /** Ο server ΑΠΕΡΡΙΨΕ το push: η συσκευή είναι πίσω από το gc_floor — τίποτα δεν
   * γράφτηκε. Ο client κάνει destructive reset και μετά ξαναστέλνει μόνο γνήσια
   * νεότερα. Προαιρετικό για συμβατότητα με παλιό server (undefined = false). */
  reset_required?: boolean;
}

export interface SyncPullRequest {
  cursor: number;
  limit?: number;
}

export interface SyncPullResponse {
  changes: SyncChange[];
  cursor: number;
  has_more: boolean;
  epoch: string;
  /** Η συσκευή είναι πίσω από το server gc_floor — πρέπει να κάνει destructive
   * resync (wipe + pull από 0) αντί να σπρώξει παλιά κατάσταση και να αναστήσει
   * σβησμένα rows. Προαιρετικό για συμβατότητα με παλιό server. */
  reset_required?: boolean;
}

export interface AdminUser {
  id: string;
  email: string;
  role: AccountRole;
  disabled: boolean;
  created_at: string;
  last_sync_at: string | null;
  row_count: number;
  /** Ενεργά (μη ληγμένα) sessions — πόσες συσκευές είναι συνδεδεμένες τώρα. */
  sessions: number;
  auth_provider: string | null;
  password_set: boolean;
  plan: 'free' | 'pro';
  plan_expires_at: string | null;
  /** `stripe` = το πλήρωσε, `admin` = δώρο. */
  plan_source: string | null;
  plan_active: boolean;
  /** Ίδιο με αυτό που βλέπει ο ίδιος ο χρήστης. */
  access: Access;
}

export interface AdminStats {
  accounts: number;
  active_accounts: number;
  disabled_accounts: number;
  admins: number;
  pro_accounts: number;
  sessions: number;
  rows: number;
  /** Λογαριασμοί που έκλεισαν δύο εβδομάδες, και πόσοι έγραψαν προπόνηση και τη δεύτερη. */
  two_weeks_old: number;
  second_week: number;
  /** `null` όταν ο server δεν μπορεί να διαβάσει το αρχείο — ΟΧΙ ψεύτικο 0. */
  db_size_bytes: number | null;
  uptime_seconds: number;
}

/** GET /api/admin/users/{id}/rows — sync_rows ενός λογαριασμού ανά πίνακα. */
export interface AdminTableBreakdown {
  tbl: string;
  row_count: number;
  deleted_count: number;
}

/** GET /api/auth/oauth/providers — με τι μπαίνει κανείς σε αυτόν τον server. */
export interface SignInMethods {
  google: boolean;
  email_code: boolean;
  /** Εγγραφή με σκέτο κωδικό: μόνο όπου δεν υπάρχει ούτε email ούτε Google. */
  password_signup: boolean;
}

// ── Προφίλ και φίλοι — server/src/social.rs ────────────────────────────────────

/** `in` = μου ζήτησε φιλία, `out` = του ζήτησα. */
export type Friendship = 'self' | 'friend' | 'in' | 'out' | null;

/** Σε ποιο σκαλί μιας έτοιμης σκάλας βρίσκεται κάποιος. */
export interface Ladder {
  /** Ο αριθμός της σκάλας στα seeds. */
  skill: number;
  done: number;
  total: number;
}

/** Ό,τι βλέπει ο ένας για τον άλλο. Ποτέ email, προπονήσεις ή βάρη. */
export interface Person {
  /** `null` όταν κοιτάς χωρίς σύνδεση. */
  account_id: string | null;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  altitude_m: number;
  /** Μέτρα των τελευταίων 7 ημερών. */
  week_m: number;
  streak_days: number;
  longest_streak_days: number;
  badges: string[];
  ladders: Ladder[];
  friendship: Friendship;
}

/** Όποιος εμφανίζεται σε λίστα συνδεδεμένου χρήστη έχει πάντα id. */
export type KnownPerson = Person & { account_id: string };

export type ReportReason = 'spam' | 'harassment' | 'nudity' | 'impersonation' | 'other';

/** GET /api/social/me */
export interface MyProfile {
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  share_profile: boolean;
  friends_count: number;
  incoming_count: number;
  outgoing_count: number;
  /** Ο διαχειριστής αφαίρεσε το περιεχόμενο του προφίλ και ο χρήστης δεν το έχει δει. */
  moderation: { at: string; reason: ReportReason } | null;
}

/** Ό,τι λείπει μένει όπως είναι· το κενό κείμενο σβήνει. */
export interface ProfilePatch {
  username?: string;
  display_name?: string;
  avatar_url?: string;
  bio?: string;
  share_profile?: boolean;
  moderation_seen?: boolean;
}

export interface PublishedStats {
  xp: number;
  week_xp: number;
  streak_days: number;
  longest_streak_days: number;
  badges: string[];
  ladders: Ladder[];
}

/** Ποιος καλεί: ό,τι βλέπει όποιος ανοίγει τον σύνδεσμο. */
export type InvitePreview = Pick<
  Person,
  'username' | 'display_name' | 'avatar_url' | 'altitude_m'
>;

export type BlockedPerson = Pick<KnownPerson, 'account_id' | 'username' | 'display_name'>;

export type Purchase = 'monthly' | 'yearly' | 'lifetime';

export interface WithdrawalReceipt {
  id: string;
  name: string;
  email: string;
  plan: Purchase;
  created_at: string;
  /** false = το email δεν έφυγε· η δήλωση ισχύει ούτως ή άλλως. */
  emailed: boolean;
  /** Υπήρχε συνδρομή και δεν θα χρεώσει ξανά. */
  subscription_stopped?: boolean;
}

export interface AdminWithdrawal {
  id: string;
  name: string;
  email: string;
  plan: Purchase;
  created_at: string;
  done_at: string | null;
  last_payment_at: string | null;
  /** Την έστειλε συνδεδεμένος με αυτό το email. Αλλιώς ίσως την έστειλε άλλος. */
  confirmed: boolean;
}

/** GET /api/admin/reports */
export interface AdminReport {
  id: string;
  reporter_id: string;
  reporter_username: string | null;
  target_account_id: string;
  target_username: string;
  reason: ReportReason;
  note: string | null;
  status: 'open' | 'reviewed' | 'dismissed';
  created_at: string;
  reviewed_at: string | null;
  reviewer_id: string | null;
}
