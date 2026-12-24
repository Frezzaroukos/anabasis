/**
 * Ποια προφίλ της συσκευής ανήκουν σε cloud λογαριασμό. Χωριστά από το
 * profileData: το χρειάζεται η σελίδα εισόδου πριν φορτώσει η βάση.
 */

const ACCOUNT_PROFILES_KEY = 'anabasis.accountProfiles';

function readAccountProfiles(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(ACCOUNT_PROFILES_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeAccountProfiles(ids: string[]): void {
  try {
    if (ids.length > 0) globalThis.localStorage?.setItem(ACCOUNT_PROFILES_KEY, JSON.stringify(ids));
    else globalThis.localStorage?.removeItem(ACCOUNT_PROFILES_KEY);
  } catch {
    /* private mode */
  }
}

/**
 * Το προφίλ ανήκει σε cloud λογαριασμό. Μένει γραμμένο κι όταν λήξει η σύνδεση,
 * ώστε ο επόμενος που θα συνδεθεί εδώ να μην πάρει τα δεδομένα του προηγούμενου.
 */
export function markAccountProfile(id: string): void {
  const ids = readAccountProfiles();
  if (!ids.includes(id)) writeAccountProfiles([...ids, id]);
}

export function isAccountProfile(id: string): boolean {
  return readAccountProfiles().includes(id);
}

/** Λογαριασμοί άλλων που έχουν ακόμα δεδομένα εδώ, γιατί κάτι τους δεν πρόλαβε να ανέβει. */
export function otherAccounts(me: string): Set<string> {
  return new Set(readAccountProfiles().filter((id) => id !== me));
}

export function unmarkAccountProfile(id: string): void {
  writeAccountProfiles(readAccountProfiles().filter((x) => x !== id));
}
