/**
 * Σταθερή ταυτότητα για τη γραμμή ρυθμίσεων, που κάθε συσκευή φτιάχνει μόνη της.
 *
 * Το sync ταιριάζει γραμμές με το `id`. Με τυχαίο id ανά συσκευή, κάθε σύνδεση
 * άφηνε στο cloud ένα ακόμη αντίγραφο με φρέσκες προεπιλογές, και το νεότερο
 * κέρδιζε: οι ρυθμίσεις του χρήστη χάνονταν σε κάθε login.
 */
import type { AppSettings } from './types';

/**
 * Ώρα που σημαίνει «δεν το άγγιξε κανείς ακόμη». Οι προεπιλογές μιας άδειας
 * συσκευής γράφονται έτσι, ώστε στο last-write-wins να χάνουν ΠΑΝΤΑ από
 * οτιδήποτε έχει ήδη επιλέξει ο χρήστης σε άλλη συσκευή.
 */
export const UNTOUCHED_AT = '1970-01-01T00:00:00.000Z';

export function isUntouched(row: { updated_at?: unknown }): boolean {
  return row.updated_at == null || String(row.updated_at) <= UNTOUCHED_AT;
}

/* ─────────── Ρυθμίσεις ─────────── */

export function settingsRowId(userId: string): string {
  return `settings:${userId}`;
}

const SETTINGS_DEFAULTS = {
  default_rest_timer_seconds: 180,
  // Κενό = «καμία προτίμηση» → η Αρχική πέφτει στην προεπιλεγμένη διάταξη.
  dashboard_cards: [],
  notify_pr: true,
  notify_session_reminder: false,
  notify_rest_timer: true,
  auto_start_rest_timer: true,
  reminder_time: null,
  reminder_days: [],
  show_e1rm: true,
  weight_unit: 'kg',
  theme: 'dark',
  coach_enabled: false,
} satisfies Partial<AppSettings>;

export function defaultSettingsRow(userId: string): AppSettings {
  return {
    ...SETTINGS_DEFAULTS,
    dashboard_cards: [],
    reminder_days: [],
    id: settingsRowId(userId),
    user_id: userId,
    created_at: new Date().toISOString(),
    updated_at: UNTOUCHED_AT,
  };
}

interface SettingsLike {
  id?: unknown;
  user_id?: unknown;
  updated_at?: unknown;
}

function hasOwnChoices(row: SettingsLike): boolean {
  const values = row as Record<string, unknown>;
  if (values.rest_timer_enabled === true) return true;
  return Object.entries(SETTINGS_DEFAULTS).some(
    ([key, value]) => values[key] != null && JSON.stringify(values[key]) !== JSON.stringify(value),
  );
}

/**
 * Πραγματική επιλογή του χρήστη ή απλώς προεπιλογές; Στη σταθερή γραμμή αρκεί
 * να έχει πειραχτεί (και η συνειδητή επιστροφή στις προεπιλογές είναι επιλογή).
 * Στις παλιές γραμμές με τυχαίο id η ώρα δεν λέει τίποτα — κάθε σύνδεση την
 * ανανέωνε — οπότε κρίνει το περιεχόμενο.
 */
function isRealChoice(row: SettingsLike): boolean {
  const canonical = row.id === settingsRowId(String(row.user_id));
  return (canonical && !isUntouched(row)) || hasOwnChoices(row);
}

/** Ολική διάταξη → ίδιος νικητής σε κάθε συσκευή, με όποια σειρά κι αν φτάσουν. */
export function settingsWin(a: SettingsLike, b: SettingsLike): boolean {
  const [realA, realB] = [isRealChoice(a), isRealChoice(b)];
  if (realA !== realB) return realA;
  const [timeA, timeB] = [Date.parse(String(a.updated_at)) || 0, Date.parse(String(b.updated_at)) || 0];
  if (timeA !== timeB) return timeA > timeB;
  const id = settingsRowId(String(a.user_id));
  if (a.id !== b.id && (a.id === id || b.id === id)) return a.id === id;
  return String(a.id) < String(b.id);
}

/**
 * Παλιά γραμμή → σταθερή γραμμή με το ίδιο περιεχόμενο και την ίδια ώρα. Αν
 * είχε μόνο προεπιλογές, χάνει και την ώρα της ώστε να μη νικά πια κανέναν.
 */
export function toCanonicalSettings<T extends SettingsLike>(row: T): T {
  return {
    ...row,
    id: settingsRowId(String(row.user_id)),
    updated_at: isRealChoice(row) ? row.updated_at : UNTOUCHED_AT,
  };
}
