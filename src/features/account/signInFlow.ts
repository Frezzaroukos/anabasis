/** Ό,τι πρέπει να θυμάται η σελίδα εισόδου όταν ο χρήστης φεύγει για λίγο από αυτήν. */

const NEXT_KEY = 'anabasis.login.next';
const PENDING_KEY = 'anabasis.login.pending';
const CODE_LIFETIME_MS = 10 * 60_000;

/**
 * Μόνο διαδρομές της εφαρμογής: ένα «//αλλού» θα έβγαζε τον χρήστη έξω. Ο browser
 * αγνοεί tabs και «/./», γι' αυτό κρίνεται η διεύθυνση όπως τη διαβάζει εκείνος.
 */
export function safePath(path: string | null): string | null {
  if (!path?.startsWith('/')) return null;
  try {
    const { origin, pathname, search, hash } = new URL(path, location.origin);
    return origin === location.origin && !pathname.startsWith('//')
      ? pathname + search + hash
      : null;
  } catch {
    return null;
  }
}

/** `?plan=` από το landing, `?next=` από σελίδα που ζήτησε είσοδο. */
function requestedPath(params: URLSearchParams): string | null {
  const plan = params.get('plan');
  return plan ? `/plans?buy=${encodeURIComponent(plan)}` : safePath(params.get('next'));
}

/** Πού πάει μετά την είσοδο. Ζει και μέσα από τη διαδρομή προς το Google. */
export function rememberNext(params: URLSearchParams): void {
  const next = requestedPath(params);
  if (next) sessionStorage.setItem(NEXT_KEY, next);
}

export function takeNext(params = new URLSearchParams()): string {
  const next = requestedPath(params) ?? safePath(sessionStorage.getItem(NEXT_KEY)) ?? '/';
  sessionStorage.removeItem(NEXT_KEY);
  return next;
}

/** Πού πήγε ο κωδικός, και ποιο αίτημα τον ζήτησε. */
export interface PendingCode {
  email: string;
  requestId: string;
}

/**
 * Στο κινητό ο κωδικός διαβάζεται σε άλλη εφαρμογή, και το iOS κλείνει συχνά αυτή
 * εδώ στο μεταξύ. Στην επιστροφή συνεχίζει από το πεδίο του κωδικού.
 */
export function savePendingCode(pending: PendingCode | null, now = Date.now()): void {
  if (pending) {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, until: now + CODE_LIFETIME_MS }));
  } else {
    localStorage.removeItem(PENDING_KEY);
  }
}

export function readPendingCode(now = Date.now()): PendingCode | null {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as
      | (Partial<PendingCode> & { until: number })
      | null;
    if (!saved?.email || !saved.requestId || saved.until <= now) return null;
    return { email: saved.email, requestId: saved.requestId };
  } catch {
    return null;
  }
}
