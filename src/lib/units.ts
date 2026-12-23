import type { WeightUnit } from './db/types';
import { formatNumber } from './number';

/**
 * kg ↔ lb μετατροπές (ορισμός SI, ακριβής): 1 lb = 0.45359237 kg. Το storage
 * στη Dexie είναι ΠΑΝΤΑ kg — αυτό το module είναι το ΜΟΝΟ σημείο μετατροπής,
 * στο boundary του display/input. Ό,τι μπαίνει στη βάση περνάει από
 * `parseWeightToKg`, ό,τι βγαίνει στην οθόνη περνάει από `formatWeight`.
 */
const KG_PER_LB = 0.45359237;

export function kgToLb(kg: number): number {
  return kg / KG_PER_LB;
}

export function lbToKg(lb: number): number {
  return lb * KG_PER_LB;
}

/**
 * 'load' = ό,τι φόρτωσε ο χρήστης. Σε kg φαίνεται όπως το έγραψε, γιατί πολλά
 * μηχανήματα γράφουν 6.8 ή 11.3· σε lb το τέταρτο της λίβρας σβήνει το σφάλμα
 * της αποθήκευσης σε kg.
 * 'computed' = ό,τι υπολογίσαμε εμείς (e1RM, όγκος): βήμα 0.5, χωρίς ψευδο-ακρίβεια.
 * 'body' = σωματικό βάρος: βήμα 0.1, όση ακρίβεια δίνει μια ζυγαριά.
 */
export type WeightGranularity = 'load' | 'computed' | 'body';

const STEP: Record<WeightGranularity, Record<WeightUnit, number>> = {
  load: { kg: 0.01, lb: 0.25 },
  computed: { kg: 0.5, lb: 0.5 },
  body: { kg: 0.1, lb: 0.1 },
};

/** Στρογγυλοποίηση σε βήμα + καθάρισμα float noise (π.χ. 0.30000000000000004). */
function roundToStep(value: number, step: number): number {
  const rounded = Math.round(value / step) * step;
  return Math.round(rounded * 1e6) / 1e6;
}

/**
 * Η τιμή (ΧΩΡΙΣ μονάδα) όπως θα φαινόταν στην επιλεγμένη μονάδα — για inputs
 * (π.χ. προ-γέμισμα ενός πεδίου) όπου ο καλών θέλει έναν αριθμό, όχι string.
 */
export function toDisplayWeight(
  kg: number,
  unit: WeightUnit,
  granularity: WeightGranularity = 'load',
): number {
  const raw = unit === 'lb' ? kgToLb(kg) : kg;
  return roundToStep(raw, STEP[granularity][unit]);
}

export interface FormatWeightOptions {
  granularity?: WeightGranularity;
  /** false = μόνο ο αριθμός, χωρίς «kg»/«lb» πίσω (π.χ. quick-log preview). */
  withUnit?: boolean;
}

/** Format ενός βάρους αποθηκευμένου σε kg, στη μονάδα του χρήστη. */
export function formatWeight(
  kg: number,
  unit: WeightUnit,
  opts: FormatWeightOptions = {},
): string {
  const { granularity = 'load', withUnit = true } = opts;
  const value = formatNumber(toDisplayWeight(kg, unit, granularity));
  return withUnit ? `${value} ${unit}` : value;
}

/**
 * Είσοδος του χρήστη (γραμμένη στη ΔΙΚΗ ΤΟΥ μονάδα) → kg για αποθήκευση.
 * 2 δεκαδικά kg: αρκετά ακριβές για οποιοδήποτε πραγματικό σενάριο, χωρίς
 * float-noise ουρές να κάθονται στη βάση.
 */
export function parseWeightToKg(value: number, unit: WeightUnit): number {
  const kg = unit === 'lb' ? lbToKg(value) : value;
  return Math.round(kg * 100) / 100;
}

/**
 * Ό,τι γράφει ένα πεδίο βάρους → kg. Όσο δείχνει ακόμη το βάρος που του δώσαμε
 * μένουν τα ίδια κιλά· αλλιώς σε lb κάθε αποθήκευση θα τα μετακινούσε λίγο.
 */
export function weightFromField(
  shown: number,
  unit: WeightUnit,
  originalKg: number | null | undefined,
): number {
  return originalKg != null && shown === toDisplayWeight(originalKg, unit)
    ? originalKg
    : parseWeightToKg(shown, unit);
}

/**
 * Μονάδα περιφέρειας σώματος που βλέπει ο χρήστης. Το storage είναι ΠΑΝΤΑ cm·
 * αν η ρύθμιση βάρους είναι lb, δείχνουμε ίντσες (αγγλοσαξονικό κοινό), αλλιώς cm.
 * Δεν υπάρχει ξεχωριστή «μονάδα μήκους» ρύθμιση — κρατάμε μία πηγή (weight_unit).
 */
export type LengthUnit = 'cm' | 'in';

export function lengthUnitFor(weightUnit: WeightUnit): LengthUnit {
  return weightUnit === 'lb' ? 'in' : 'cm';
}

const CM_PER_IN = 2.54;

export function cmToIn(cm: number): number {
  return cm / CM_PER_IN;
}

export function inToCm(inches: number): number {
  return inches * CM_PER_IN;
}

/** cm → τιμή στη μονάδα εμφάνισης (ένας δεκαδικός), με float cleanup. */
export function toDisplayLength(cm: number, unit: LengthUnit): number {
  const raw = unit === 'in' ? cmToIn(cm) : cm;
  return Math.round(raw * 10) / 10;
}

/** Είσοδος χρήστη (στη μονάδα του) → cm για αποθήκευση (2 δεκαδικά). */
export function parseLengthToCm(value: number, unit: LengthUnit): number {
  const cm = unit === 'in' ? inToCm(value) : value;
  return Math.round(cm * 100) / 100;
}

/** Format περιφέρειας αποθηκευμένης σε cm, στη μονάδα του χρήστη (π.χ. «82.5 cm»). */
export function formatLength(
  cm: number,
  unit: LengthUnit,
  opts: { withUnit?: boolean } = {},
): string {
  const { withUnit = true } = opts;
  const value = formatNumber(toDisplayLength(cm, unit));
  return withUnit ? `${value} ${unit}` : value;
}
