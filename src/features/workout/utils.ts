import type { Activity, ActivityKind, SetEntry, SetType, WeightUnit } from '@/lib/db/types';
import { formatWeight } from '@/lib/units';

export function formatLoad(
  weightKg: number | null,
  bodyweightKg: number | null,
  unit: WeightUnit = 'kg',
): string {
  if (weightKg != null && bodyweightKg != null) {
    return `BW+${formatWeight(weightKg, unit, { withUnit: false })}${unit}`;
  }
  if (weightKg != null) return formatWeight(weightKg, unit, { withUnit: false }) + unit;
  return 'BW';
}

/** Ένα σετ με μια ματιά: «80kg × 5», «BW × 8 + 3 + 2», «BW · 12s», «BW × max». */
export function formatSet(
  set: Pick<
    SetEntry,
    'weight_kg' | 'bodyweight_kg' | 'reps' | 'rest_pause_reps' | 'hold_seconds' | 'set_type'
  >,
  unit: WeightUnit = 'kg',
): string {
  const openEnded = set.set_type === 'amrap' && set.reps == null && set.hold_seconds == null;
  const reps = [set.reps ?? (openEnded ? 'max' : null), ...(set.rest_pause_reps ?? [])].filter(
    (part) => part != null,
  );
  return [
    formatLoad(set.weight_kg, set.bodyweight_kg, unit),
    reps.length > 0 && `× ${reps.join(' + ')}`,
    set.hold_seconds != null && `· ${set.hold_seconds}s`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Fallback μόνο για όσο δεν έχει φορτώσει ακόμα (ή λείπει) η εγγραφή
 * Activity — π.χ. πρώτο render πριν απαντήσει το liveQuery. Η πηγή αλήθειας
 * είναι πλέον `activity.uses_sets`/`activity.tracks_distance` στη βάση.
 */
export const SET_LOGGED_ACTIVITY_KINDS: ActivityKind[] = ['strength', 'skill'];
export const DISTANCE_ACTIVITY_KINDS: ActivityKind[] = ['run', 'cycling', 'swim'];

/** true = logger με σετ/επαναλήψεις· false = χρόνος (+ απόσταση). Data-driven. */
export function isSetLoggedActivity(
  activity: Activity | undefined,
  kind: ActivityKind,
): boolean {
  if (activity) return activity.uses_sets;
  return SET_LOGGED_ACTIVITY_KINDS.includes(kind);
}

/** true = έχει νόημα η απόσταση (και άρα ο ρυθμός) γι' αυτή τη δραστηριότητα. */
export function isDistanceTrackedActivity(
  activity: Activity | undefined,
  kind: ActivityKind,
): boolean {
  if (activity) return activity.tracks_distance;
  return DISTANCE_ACTIVITY_KINDS.includes(kind);
}

/** Τιμές φόρμας ενός σετ — βάρος/επαναλήψεις + προαιρετική ένταση (RPE/RIR/tempo). */
export interface SetFormValues {
  weightKg: number | null;
  reps: number | null;
  rpe: number | null;
  rir: number | null;
  tempo: string | null;
}

/** Τύποι σετ που ενώνονται σε αλυσίδα μέσω κοινού group_id. */
export const CHAIN_SET_TYPES: SetType[] = ['dropset', 'superset'];

export type ChainType = 'dropset' | 'superset';

export function isChainSetType(t: SetType): t is ChainType {
  return (CHAIN_SET_TYPES as SetType[]).includes(t);
}

/** Ενεργή αλυσίδα σετ (dropset/superset) στο τρέχον workout. */
export interface SetChain {
  id: string;
  type: ChainType;
}

export interface ResolvedSetGroup {
  groupId: string | null;
  chain: SetChain | null;
}

/**
 * Αποφασίζει το group_id ενός νέου σετ δεδομένου του τύπου του και της
 * τρέχουσας ενεργής αλυσίδας. Ίδιος τύπος chain όσο είναι ήδη ενεργή →
 * ξαναχρησιμοποιεί το group_id (συνέχεια της αλυσίδας). Διαφορετικός
 * chain-τύπος (ή καμία ενεργή αλυσίδα) → ανοίγει καινούρια με το `newId`
 * που παράγεται απ' έξω (crypto.randomUUID), ώστε η συνάρτηση να μένει pure.
 * Μη-chain τύποι (normal/warmup/rest_pause/amrap/failure) δεν αγγίζουν την αλυσίδα.
 */
export function resolveSetGroup(
  setType: SetType,
  activeChain: SetChain | null,
  newId: string,
): ResolvedSetGroup {
  if (!isChainSetType(setType)) {
    return { groupId: null, chain: activeChain };
  }
  if (activeChain && activeChain.type === setType) {
    return { groupId: activeChain.id, chain: activeChain };
  }
  const chain: SetChain = { id: newId, type: setType };
  return { groupId: chain.id, chain };
}

/*
 * Δεν είναι brand χρώματα — χρειάζονται 5 ξεχωριστές αποχρώσεις για να
 * ξεχωρίζουν παράλληλες αλυσίδες, κάτι που το 2-accent σύστημα δεν καλύπτει.
 * Πιο λεπτή γραμμή + διαφάνεια ώστε να μη φωνάζουν πάνω στο ήσυχο dark UI.
 */
const CHAIN_COLOR_CLASSES = [
  'border-l-2 border-amber-500/80',
  'border-l-2 border-sky-500/80',
  'border-l-2 border-fuchsia-500/80',
  'border-l-2 border-emerald-500/80',
  'border-l-2 border-rose-500/80',
];

/** Σταθερό χρώμα ανά group_id (hash) — ίδια αλυσίδα = ίδιο χρώμα σε όλες τις κάρτες. */
export function groupColorClass(groupId: string): string {
  let hash = 0;
  for (let i = 0; i < groupId.length; i++) {
    hash = (hash * 31 + groupId.charCodeAt(i)) >>> 0;
  }
  return CHAIN_COLOR_CLASSES[hash % CHAIN_COLOR_CLASSES.length]!;
}

/**
 * Ένα set-logged workout χωρίς κανένα σετ είναι ένα καθαρό draft — π.χ. μια
 * backdated έναρξη από μέρα προγράμματος που ξεχάστηκε/ξανασκέφτηκε. Αν
 * «κλείσει» σαν κανονική προπόνηση, μένει για πάντα μια φανταστική
 * ολοκληρωμένη εγγραφή με μηδέν σετ (μολύνει calendar/history/adherence) —
 * και όσο μένει ανοιχτή, μπλοκάρει την ΕΠΟΜΕΝΗ πραγματική προπόνηση (μία
 * ενεργή τη φορά, βλ. startWorkoutFromProgram guard). Γι' αυτό αποφασίζουμε
 * να απορριφθεί (soft delete) αντί να «τελειώσει». Δεν εφαρμόζεται σε
 * δραστηριότητες χωρίς σετ (run/bike/...) — εκεί δεν υπάρχει αξιόπιστος
 * τρόπος να ξέρουμε αν είναι «άδειο» χωρίς να αγνοήσουμε νόμιμα δεδομένα.
 */
export function isEmptyDraftWorkout(isSetLogged: boolean, setsCount: number): boolean {
  return isSetLogged && setsCount === 0;
}

/** Ρυθμός σε min:ss/km. null αν δεν υπάρχει έγκυρη απόσταση ή χρόνος. */
export function formatPaceMinPerKm(elapsedSeconds: number, km: number): string | null {
  if (!(km > 0) || !(elapsedSeconds > 0)) return null;
  const secPerKm = elapsedSeconds / km;
  let m = Math.floor(secPerKm / 60);
  let s = Math.round(secPerKm % 60);
  if (s === 60) {
    s = 0;
    m += 1;
  }
  return `${m}:${String(s).padStart(2, '0')}/km`;
}

/**
 * Προτεινόμενο βάρος για drop set: ~80% του προηγούμενου σετ, στρογγυλεμένο στα
 * 2.5 kg (το μικρότερο πραγματικό βήμα δίσκου). Είναι ΜΟΝΟ προ-συμπλήρωση που ο
 * χρήστης αλλάζει ελεύθερα — γλιτώνει το πληκτρολόγιο στο συνηθισμένο drop.
 * Επιστρέφει null όταν δεν βγαίνει ρεαλιστική πτώση (π.χ. 2.5 kg → 0).
 */
export function suggestDropWeightKg(previousKg: number | null): number | null {
  if (previousKg == null || !Number.isFinite(previousKg) || previousKg <= 0) return null;
  const dropped = Math.round((previousKg * 0.8) / 2.5) * 2.5;
  if (dropped <= 0 || dropped >= previousKg) return null;
  return dropped;
}
