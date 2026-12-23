import { useEffect, useReducer, useSyncExternalStore } from 'react';

/**
 * Το χρονόμετρο της προπόνησης: το ξεκινά και το σταματά ο χρήστης, δεν τρέχει
 * μόνο του. Ό,τι μέτρησε γίνεται η διάρκεια της προπόνησης.
 *
 * Μία τιμή ανά προπόνηση, στο localStorage, ώστε να επιβιώνει από κλείσιμο. Τη
 * διαβάζουν μαζί το κουμπί στην κεφαλίδα και η φόρμα του τρεξίματος.
 */
interface Stopwatch {
  /** ms που μετρήθηκαν ως την τελευταία παύση. */
  acc: number;
  /** epoch ms της τελευταίας εκκίνησης, ή null όταν είναι σταματημένο. */
  since: number | null;
}

const KEY = (id: string) => `anabasis.stopwatch.${id}`;
const listeners = new Set<() => void>();
/** Για όσο δεν υπάρχει localStorage. */
const memory = new Map<string, string>();

function load(id: string): string | null {
  try {
    if (globalThis.localStorage) return globalThis.localStorage.getItem(KEY(id));
  } catch {
    /* κλειδωμένο localStorage */
  }
  return memory.get(id) ?? null;
}

function save(id: string, state: Stopwatch | null): void {
  const raw = state && JSON.stringify(state);
  if (raw) memory.set(id, raw);
  else memory.delete(id);
  try {
    if (raw) globalThis.localStorage?.setItem(KEY(id), raw);
    else globalThis.localStorage?.removeItem(KEY(id));
  } catch {
    /* μένει στη μνήμη */
  }
  for (const notify of listeners) notify();
}

function parse(raw: string | null): Stopwatch {
  try {
    const { acc, since } = JSON.parse(raw ?? '{}') as Partial<Stopwatch>;
    return { acc: Number(acc) || 0, since: typeof since === 'number' ? since : null };
  } catch {
    return { acc: 0, since: null };
  }
}

const elapsed = ({ acc, since }: Stopwatch) =>
  acc + (since == null ? 0 : Math.max(0, Date.now() - since));
const toSeconds = (state: Stopwatch) => Math.round(elapsed(state) / 1000);

/** Πόσα δευτερόλεπτα μέτρησε ο χρήστης· 0 αν δεν το άγγιξε. */
export function readStopwatchSeconds(id: string): number {
  return toSeconds(parse(load(id)));
}

/** Ο χρόνος που έγραψε ο χρήστης με το χέρι, σαν να τον είχε μετρήσει. */
export function setStopwatch(id: string, seconds: number): void {
  save(id, { acc: seconds * 1000, since: null });
}

export function clearStopwatch(id: string): void {
  save(id, null);
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

export function useManualStopwatch(id: string) {
  const state = parse(useSyncExternalStore(subscribe, () => load(id)));
  const running = state.since != null;
  const [, tick] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [running]);

  const toggle = () =>
    save(id, running ? { acc: elapsed(state), since: null } : { acc: state.acc, since: Date.now() });

  return { seconds: toSeconds(state), running, toggle };
}
