import { i18n } from '@/i18n';

/**
 * Ημερομηνίες στη γλώσσα της εφαρμογής, όχι της συσκευής. Ο μήνας γράφεται πάντα
 * με γράμματα: το «12/11» άλλοι το διαβάζουν Νοέμβριο κι άλλοι Δεκέμβριο.
 */
const locale = () => i18n.resolvedLanguage ?? 'en';

/**
 * `YYYY-MM-DD` → Date στις 12:00 ΤΟΠΙΚΗ ώρα. Το `new Date('2026-11-22')` διαβάζεται
 * ως UTC· σε ζώνη πίσω από το UTC η ετικέτα δείχνει την προηγούμενη μέρα.
 */
export function localNoon(day: string): Date {
  return new Date(`${day.slice(0, 10)}T12:00:00`);
}

const STYLES = {
  short: { day: 'numeric', month: 'short' },
  medium: { day: 'numeric', month: 'short', year: 'numeric' },
  weekday: { weekday: 'short', day: 'numeric', month: 'short' },
  long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  month: { month: 'short', year: 'numeric' },
  fullMonth: { month: 'long', year: 'numeric' },
  dayMonth: { day: 'numeric', month: 'long' },
  dayName: { weekday: 'long' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

/** `YYYY-MM-DD` ή πλήρης χρόνος ISO, στην τοπική μέρα. */
export function formatDay(day: string, style: keyof typeof STYLES = 'medium'): string {
  const date = day.length === 10 ? localNoon(day) : new Date(day);
  return date.toLocaleDateString(locale(), STYLES[style]);
}

/** Το έτος μόνο όταν δεν είναι το φετινό: «17 Δεκ», αλλά «28 Αυγ 2025». */
export function formatRecentDay(day: string): string {
  const date = day.length === 10 ? localNoon(day) : new Date(day);
  return formatDay(day, date.getFullYear() === new Date().getFullYear() ? 'short' : 'medium');
}

/** Μέρα και ώρα μιας στιγμής (ISO). */
export function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
}
