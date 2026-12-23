/**
 * Multi-exercise workout notes parser ("Quick Paste").
 *
 * Μετατρέπει ελεύθερες σημειώσεις προπόνησης (μία άσκηση ανά γραμμή, π.χ. από
 * Notes/Telegram/Notion) σε δομημένες ασκήσεις + σετ, με έξυπνο ταίριασμα στη
 * βιβλιοθήκη ασκήσεων του χρήστη (Ελληνικά + Αγγλικά + συντομογραφίες).
 *
 * Καθαρό module (χωρίς DB calls) — εύκολο στον έλεγχο και στο live preview.
 */

import { inferExerciseDefaults } from '@/lib/domain/exerciseDefaults';
import { findByName, nameKey, normalizeExerciseText } from '@/lib/domain/exerciseNames';
import type { Exercise, WeightUnit } from '@/lib/db/types';
import {
  matchExerciseName,
  type ExerciseMatch,
  type ExerciseMemory,
  type MatchConfidence,
} from './matchExercise';
import { parseQuickSets, type QuickSet } from './quickLog';
import { canonicalSets, canonicalTimes, hasSeconds, takeRemarks } from './setNotation';

/** Τα σετ μιας γραμμής, διαβασμένα για συγκεκριμένη άσκηση. */
export interface SetsReading {
  sets: QuickSet[];
  /** Η άσκηση είναι hold (τα «reps» είναι δευτερόλεπτα). */
  isHold: boolean;
  /** Ασυνήθιστη τιμή (π.χ. 1100kg από χαμένο «+») — σημαδεύεται στο preview για έλεγχο. */
  hasSuspectValues: boolean;
  /** Γράφτηκαν δευτερόλεπτα σε άσκηση που μετρά επαναλήψεις: το «3x30s» δεν είναι 30 επαναλήψεις. */
  secondsAsReps: boolean;
  /** Βρέθηκαν αριθμοί αλλά κανένα έγκυρο σετ (π.χ. «80kg 0») — δείχνεται για διόρθωση, δεν αποθηκεύεται. */
  unreadable: boolean;
}

export interface ParsedWorkoutLine extends SetsReading {
  id: string;
  rawLine: string;
  rawName: string;
  setsText: string;
  /** «Me d.set Lateral raises»: η γραμμή συνεχίζει ως drop set. */
  startsAsDrop: boolean;
  matchedExerciseId: string | null;
  suggestedName: string;
  /** Το όνομα όπως γράφτηκε, για όποιον προτιμά νέα άσκηση από την αντιστοίχιση. */
  writtenName: string;
  confidence: MatchConfidence;
  /** Προαιρετική σημείωση από το κείμενο (π.χ. «Standing tall arms») αν η άσκηση ταίριαξε σε γενικότερη. */
  noteHint: string | null;
  /** Ό,τι είχε αριθμούς χωρίς να είναι σετ: «rest 90s», «tempo 3-1-1». Μένει ως σημείωση. */
  remarks: string | null;
}

export type DateHeaderWarning =
  | { kind: 'year_typo'; rawYear: number; fixedYear: number }
  /** «Τρίτη 2/12», ενώ η 2/12 ήταν Τετάρτη· `nearest` = η κοντινότερη Τρίτη, αν έχει περάσει. */
  | { kind: 'weekday_mismatch'; nearest: string | null }
  /** Μέρα που δεν έχει έρθει: μπαίνει η σημερινή. */
  | { kind: 'future' };

export interface ParsedDateHeader {
  rawHeader: string;
  /** YYYY-MM-DD, ποτέ στο μέλλον (με διόρθωση προφανούς τυπογραφικού έτους, π.χ. 2926). */
  date: string;
  /** Ό,τι γράφτηκε δίπλα στην ημερομηνία: «27/11 Push day» → «Push day». */
  title: string | null;
  warnings: DateHeaderWarning[];
}

export interface ParsedWorkoutSession {
  id: string;
  date: string;
  dateHeader: ParsedDateHeader | null;
  lines: ParsedWorkoutLine[];
}

const SUSPECT_WEIGHT_KG = 350;
const SUSPECT_REPS = 100;
const SUSPECT_HOLD_SECONDS = 600;

const WEEKDAY_TO_JS: Record<string, number> = {
  κυριακη: 0, κυρ: 0, sun: 0, sunday: 0,
  δευτερα: 1, δευ: 1, mon: 1, monday: 1,
  τριτη: 2, τρι: 2, tue: 2, tues: 2, tuesday: 2,
  τεταρτη: 3, τετ: 3, wed: 3, wednesday: 3,
  πεμπτη: 4, πεμ: 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  παρασκευη: 5, παρ: 5, fri: 5, friday: 5,
  σαββατο: 6, σαβ: 6, sat: 6, saturday: 6,
};

const MONTHS = [
  'jan|january|ιαν|ιανουαριου',
  'feb|february|φεβ|φεβρουαριου',
  'mar|march|μαρ|μαρτιου',
  'apr|april|απρ|απριλιου',
  'may|μαι|μαιου',
  'jun|june|ιουν|ιουνιου',
  'jul|july|ιουλ|ιουλιου',
  'aug|august|αυγ|αυγουστου',
  'sep|sept|september|σεπ|σεπτ|σεπτεμβριου',
  'oct|october|οκτ|οκτωβριου',
  'nov|november|νοε|νοεμβριου',
  'dec|december|δεκ|δεκεμβριου',
].map((names) => new Set(names.split('|')));

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

interface WrittenDate {
  day: number;
  month: number;
  /** `null` = δεν γράφτηκε έτος. */
  year: number | null;
  rest: string;
}

/** «27-11-2026», «2026-11-27», «27/11», «5 October 2026», «Dec 23» — στην αρχή του κειμένου. */
function readDate(text: string): WrittenDate | null {
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (iso) return { year: +iso[1]!, month: +iso[2]!, day: +iso[3]!, rest: text.slice(iso[0].length) };
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}|\d{2}))?(?![\d/.-])/);
  if (dmy) {
    const year = dmy[3] ? (dmy[3].length === 2 ? 2000 + +dmy[3] : +dmy[3]) : null;
    return { day: +dmy[1]!, month: +dmy[2]!, year, rest: text.slice(dmy[0].length) };
  }
  const named =
    text.match(/^(?<day>\d{1,2})(?:st|nd|rd|th|η|ης)?\s+(?<month>\p{L}{3,})\.?,?(?:\s+(?<year>\d{4}))?(?!\d)/u) ??
    text.match(/^(?<month>\p{L}{3,})\.?\s+(?<day>\d{1,2})(?:st|nd|rd|th)?(?![\dx.,]\d|\d|\p{L}),?(?:\s+(?<year>\d{4}))?(?!\d)/u);
  if (!named?.groups) return null;
  const month = MONTHS.findIndex((names) => names.has(normalizeExerciseText(named.groups!.month!)));
  if (month < 0) return null;
  return {
    day: +named.groups.day!,
    month: month + 1,
    year: named.groups.year ? +named.groups.year : null,
    rest: text.slice(named[0].length),
  };
}

/**
 * «… 36kg close grip Τρίτη 15-12-2026»: στην αντιγραφή χάθηκε η αλλαγή γραμμής και η
 * επικεφαλίδα της επόμενης προπόνησης κόλλησε στην τελευταία άσκηση της προηγούμενης.
 */
function splitTrailingDate(line: string): string[] {
  const m = line.match(/(\p{L}+)\.?,?\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\s*[):.]*\s*$/u);
  if (!m || !m.index || WEEKDAY_TO_JS[normalizeExerciseText(m[1]!)] === undefined) return [line];
  return [line.slice(0, m.index), line.slice(m.index)];
}

/** Ημερομηνία μέσα σε γραμμή που δεν είναι επικεφαλίδα: ποτέ σετ. */
const DATE_INSIDE_LINE =
  /(?<!\d)(?:\d{4}-\d{2}-\d{2}(?:T[\d:.+Z-]*)?|\d{1,2}([-/.])\d{1,2}\1\d{4})(?!\d)/g;

function toDay(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Η κοντινότερη ημερομηνία (έως 3 μέρες πριν ή μετά) που πέφτει σε αυτή τη μέρα της εβδομάδας. */
function nearestWeekday(date: Date, weekday: number): Date {
  const offset = ((weekday - date.getDay() + 10) % 7) - 3;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

/**
 * Αναγνωρίζει γραμμή-επικεφαλίδα ημερομηνίας («Παρασκευή 27-11-2026», «Τρίτη
 * 02-12-2926», «Fri 27/11/2026», «Monday, 5 October 2026 at 18:03», «27/11 Push
 * day») ώστε να μην διαβάζεται σαν άσκηση και να χωρίζει πολλαπλές προπονήσεις.
 */
export function parseDateHeader(rawLine: string, today = toDay(new Date())): ParsedDateHeader | null {
  const thisYear = Number(today.slice(0, 4));
  let s = rawLine.trim().replace(/^[\s(•*#-]+/, '').trim();
  if (!s) return null;

  // Προαιρετική μέρα της εβδομάδας στην αρχή (EL/EN).
  let expectedWeekday: number | null = null;
  const firstWord = s.match(/^(\p{L}+)\.?,?\s+/u);
  const weekday = firstWord ? WEEKDAY_TO_JS[normalizeExerciseText(firstWord[1]!)] : undefined;
  if (firstWord && weekday !== undefined) {
    expectedWeekday = weekday;
    s = s.slice(firstWord[0].length);
  }

  const written = readDate(s);
  if (!written) return null;
  // Μετά την ημερομηνία χωρούν ώρα και τίτλος («at 18:03», «- Push day»), όχι σετ: το
  // «10/8 pull ups 5x5» δεν είναι ημερομηνία.
  const rest = written.rest
    .replace(/^[\s,]*(?:at|στις)?\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|πμ|μμ))?/iu, '')
    .replace(/^[\s):;,–—-]+/, '')
    .replace(/[\s):;]+$/, '');
  if (/\d/.test(rest)) return null;

  const { day, month } = written;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Χωρίς έτος εννοείς την τελευταία φορά: το «28/12» γραμμένο τον Ιανουάριο είναι πέρσι.
  const lastTime = `${thisYear}-${pad2(month)}-${pad2(day)}` > today ? thisYear - 1 : thisYear;
  let year = written.year ?? lastTime;

  const warnings: DateHeaderWarning[] = [];
  if (year < 2000 || year > thisYear + 1) {
    warnings.push({ kind: 'year_typo', rawYear: year, fixedYear: lastTime });
    year = lastTime;
  }

  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
    return null;
  }

  let date = toDay(check);
  if (date > today) {
    warnings.push({ kind: 'future' });
    date = today;
  } else if (expectedWeekday != null && check.getDay() !== expectedWeekday) {
    const nearest = toDay(nearestWeekday(check, expectedWeekday));
    warnings.push({ kind: 'weekday_mismatch', nearest: nearest > today ? null : nearest });
  }

  return { rawHeader: rawLine.trim(), date, title: rest || null, warnings };
}

function stripOuterWrapper(line: string): string {
  let s = line.trim();
  // Strip bullet/numbering prefixes like "- ", "• ", "1. ", "A1) ", "(." from pasted notes.
  s = s.replace(/^(?:[-•*]\s+|[A-Za-z]?\d{1,2}[.)]\s+|[A-Da-d][.)]\s+|\(\.\s*)/, '').trim();
  // Strip unmatched trailing ")" if the line had no matching "(" (e.g. from wrapping the whole paste in parens).
  const opens = (s.match(/\(/g) ?? []).length;
  const closes = (s.match(/\)/g) ?? []).length;
  if (closes > opens && s.endsWith(')')) {
    s = s.slice(0, -1).trim();
  }
  return s;
}

interface NameAndSets {
  rawName: string;
  setsText: string;
}

const WEIGHT_OR_SETS = '(?:\\d+(?:[.,]\\d+)?\\s*(?:kgs?|lbs?|κιλ(?:ά|α))|\\d+\\s*x\\s*\\d+)';
/** «Bench 80kg» πριν από «: 5,5,5», ή «Bench (80kg)» πριν από «3x8»: μέρος των σετ. */
const NUMBERS_IN_NAME = new RegExp(`^(.*?\\p{L}.*?)\\s+\\(?@?\\s*(${WEIGHT_OR_SETS})\\)?\\s*[-,]?$`, 'iu');

function withNumbersInSets(split: NameAndSets): NameAndSets {
  const inName = split.rawName.match(NUMBERS_IN_NAME);
  if (!inName || /\d/.test(inName[1]!.replace(/\([^()]*\)/g, ''))) return split;
  return { rawName: inName[1]!.trim(), setsText: `${inName[2]} ${split.setsText}` };
}

/**
 * Χωρίζει μια γραμμή σε «όνομα άσκησης» + «σετ».
 * Ψάχνει το πρώτο `:` ή `;` έξω από παρενθέσεις (ώστε παρενθετικά σχόλια στο
 * όνομα όπως «Rows machine για sat(καλησθενικη άσκηση ):18kg 4xmax» να μένουν
 * στο όνομα). Αλλιώς χωρίζει στον πρώτο «αριθμητικό» όρο που ξεκινά μετά από
 * κενό (π.χ. «Bench 80kg 5+5», «Squat 100 5,5,5», «Έλξεις 4x8»).
 */
function splitNameAndSets(line: string): NameAndSets | null {
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0 && (ch === ':' || ch === ';')) {
      const name = line.slice(0, i).trim();
      const rest = line.slice(i + 1).trim();
      if (name && rest) return withNumbersInSets({ rawName: name, setsText: rest });
    }
  }

  // Πρώτος αριθμός (ή «x8», «+20», «bw 3x8») που ξεκινά token έξω από παρένθεση.
  depth = 0;
  for (let i = 1; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0 && /\s/.test(line[i - 1]!) && /^(?:(?:bw|bodyweight)\s*\+\s*|[+x@]\s*)?\d/i.test(line.slice(i))) {
      const name = line.slice(0, i).replace(/[\s,–—-]+$/, '').trim();
      if (name.length > 1) return withNumbersInSets({ rawName: name, setsText: line.slice(i).trim() });
    }
  }
  return null;
}

const SETS_FIRST = /^(\d+\s*x\s*(?:\d+(?:[.,]\d+)?s?|max|amrap))\s+(?:of\s+)?(\p{L}.*)$/iu;
const COUNT_FIRST = /^(\d+)\s+(\p{L}.*)$/u;

/** «3x10 push ups», «3x8 bench press 80kg»: τα σετ πριν από το όνομα. */
function splitSetsFirst(line: string): NameAndSets | null {
  const m = canonicalSets(line).match(SETS_FIRST);
  if (!m) return null;
  const tail = splitNameAndSets(m[2]!);
  return tail
    ? { rawName: tail.rawName, setsText: `${m[1]} ${tail.setsText}` }
    : { rawName: m[2]!.trim(), setsText: m[1]! };
}

const LEADING_DROP_RE = /^(?:(?:με|me)\s+)?(?:drop\s*sets?|dropsets?|d\.?\s*sets?)\b[:\s-]*/iu;
const EXPLICIT_WEIGHT_HINT_RE =
  /\d+(?:[.,]\d+)?\s*(?:kgs?|lbs?|κιλ[αάόο]?|kilos?|dumbbells?|dumbells?|db|kettlebells?|kb)(?![\p{L}\d])/iu;

function cleanSuggestedName(rawName: string): string {
  return rawName
    .replace(LEADING_DROP_RE, '')
    .replace(/\s*-?\s*reps\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const DROP_IN_BRACKETS =
  /\(\s*((?:drop\s*sets?|dropsets?|d\.?\s*sets?|supersets?|ss)\b[^()]*\d[^()]*)\)/giu;
/** Το superset είναι άλλη άσκηση με δικά της κανονικά σετ, όχι drop set. */
const LEADING_SUPERSET = /^(?:supersets?|ss)\b[:\s-]*(?:(?:with|w\/|με|me)\s+)?/iu;

/**
 * Παρένθεση με drop set ΑΛΛΗΣ άσκησης γίνεται δική της γραμμή: «… 8+6+5 (d set Με βαράκια για
 * planche: 20kg 4)». Χωρίς «:», μόνο όταν το όνομα είναι γνωστή άσκηση («… (d.set Hammer curls
 * 16kg 7)»)· το «(d.set 24kg 4)» μένει στην ίδια.
 */
function expandCompositeLine(rawLine: string, { exercises, memory }: NoteContext): string[] {
  const exerciseIn = (text: string) => {
    const name = splitNameAndSets(text)?.rawName.replace(LEADING_DROP_RE, '').trim();
    return name ? matchExerciseName(name, exercises, memory).exercise : null;
  };
  const embedded: string[] = [];
  const main = rawLine
    .replace(DROP_IN_BRACKETS, (whole, inner: string) => {
      const written = inner.trim().replace(LEADING_SUPERSET, '');
      const other = exerciseIn(written);
      if (!inner.includes(':') && (!other || other.id === exerciseIn(rawLine)?.id)) return whole;
      embedded.push(written);
      return '';
    })
    .trim();
  return main ? [main, ...embedded] : embedded;
}

/** «10 8 6» με κενά μόνο: επαναλήψεις, εκτός αν ο πρώτος ξεχωρίζει τόσο που είναι βάρος. */
function plainRepList(setsText: string): boolean {
  if (/^(?:x\s*)?\d+$/i.test(setsText)) return true;
  if (!/^\d+(?:\s*[\s,]\s*\d+)+$/.test(setsText)) return false;
  // «30 5,4,3»: άλλο διαχωριστικό μετά τον πρώτο αριθμό σημαίνει βάρος.
  if (/^\d+\s+\d+\s*,/.test(setsText)) return false;
  const [first, second] = setsText.split(/[\s,]+/).map(Number);
  return first! < 2 * second!;
}

/** «12x3» σε άσκηση σωματικού βάρους: 12 σετ, όχι 12 κιλά. */
const SETS_NOT_WEIGHT = /^(?:[1-9]|1[0-2])\s*x\s*\d+(?:[\s,]+(?:[1-9]|1[0-2])\s*x\s*\d+)*$/i;

function hasSuspectSets(sets: QuickSet[], isHold: boolean): boolean {
  return (
    sets.length === 0 ||
    sets.some(
      (s) =>
        (s.weightKg != null && s.weightKg > SUSPECT_WEIGHT_KG) ||
        (s.reps != null && s.reps > (isHold ? SUSPECT_HOLD_SECONDS : SUSPECT_REPS)),
    )
  );
}

/**
 * Διαβάζει τα σετ μιας γραμμής για συγκεκριμένη άσκηση. `null` = νέα άσκηση, και
 * τότε το όνομα και τα γραμμένα δευτερόλεπτα λένε τι είδους είναι.
 */
export function readSets(
  setsText: string,
  exercise: Exercise | null,
  rawName: string,
  unit: WeightUnit,
  startsAsDrop = false,
): SetsReading {
  const seconds = hasSeconds(setsText);
  const kind = exercise ?? inferExerciseDefaults(rawName, seconds);
  const isHold = kind.default_unit === 'sec';
  // Κάθε γραμμή «Set 1: …» κάτω από το όνομα είναι χωριστό κομμάτι.
  const parts = canonicalSets(setsText, unit).split(';').map((part) => part.trim());
  const text = parts.join('; ');
  // Αν τα σετ έχουν ρητό βάρος (π.χ. «Pistol squats me bw: 12,5 dumbell 3+2+2»),
  // το «bw» στο όνομα περιγράφει την κίνηση, δεν σβήνει το βάρος.
  const namedBodyweight =
    /(?<!\p{L})(?:bw|bodyweight)(?!\p{L})/iu.test(rawName) && !EXPLICIT_WEIGHT_HINT_RE.test(text);
  const bodyweightReps =
    kind.is_bodyweight &&
    !/^weighted\b/i.test(kind.name) &&
    parts.every((part) => plainRepList(part) || SETS_NOT_WEIGHT.test(part));
  const weighted = !(
    namedBodyweight ||
    isHold ||
    bodyweightReps ||
    (kind.is_bodyweight && !kind.is_weighted)
  );
  const sets = parts.flatMap((part) =>
    parseQuickSets(namedBodyweight ? `bw ${part}` : part, weighted, unit),
  );
  return {
    sets: startsAsDrop ? applyLeadingDropSet(sets) : sets,
    isHold,
    unreadable: sets.length === 0,
    hasSuspectValues: hasSuspectSets(sets, isHold),
    secondsAsReps: seconds && !isHold,
  };
}

function applyLeadingDropSet(sets: QuickSet[]): QuickSet[] {
  if (sets.length === 0) return sets;
  const weights = sets.map((s) => s.weightKg).filter((w): w is number => w != null);
  const distinctWeights = new Set(weights);
  // Αν υπάρχουν πολλαπλά βάρη σε φθίνουσα κλίμακα (π.χ. 30kg → 26kg → 20kg),
  // το πρώτο/βαρύτερο βάρος μένει κανονικό με dropGroup=1 και τα χαμηλότερα γίνονται dropset.
  if (distinctWeights.size >= 2) {
    const topWeight = sets[0]!.weightKg;
    return sets.map((s) =>
      s.weightKg != null && topWeight != null && s.weightKg < topWeight
        ? { ...s, setType: s.setType ?? 'dropset', dropGroup: s.dropGroup ?? 1 }
        : { ...s, dropGroup: s.dropGroup ?? 1 },
    );
  }
  // Ενιαίο βάρος (π.χ. «D.set ... για Sat: 16kg 8+6»): όλη η γραμμή είναι dropset.
  return sets.map((s) => ({ ...s, setType: s.setType ?? 'dropset' }));
}

/** Με γραμμένο βάρος, η άσκηση με το «Weighted» μπροστά είναι η σωστή. */
const WEIGHTED_TWIN: Record<string, string> = {
  'pistol squat': 'weighted pistol squat',
  'pull ups': 'weighted pull ups',
};

function preferWeighted(match: ExerciseMatch, setsText: string, exercises: Exercise[]): ExerciseMatch {
  const twin = match.exercise && WEIGHTED_TWIN[normalizeExerciseText(match.exercise.name)];
  if (!twin || !EXPLICIT_WEIGHT_HINT_RE.test(setsText)) return match;
  const active = exercises.filter((e) => !e.is_archived && e.deleted_at == null);
  return { ...match, exercise: findByName(active, twin) ?? match.exercise };
}

interface NoteContext {
  exercises: Exercise[];
  unit: WeightUnit;
  memory: ExerciseMemory;
}

function buildLine(
  rawLine: string,
  id: string,
  split: NameAndSets,
  remarks: string[],
  { exercises, unit, memory }: NoteContext,
): ParsedWorkoutLine | null {
  const startsAsDrop = LEADING_DROP_RE.test(split.rawName);
  const rawName = split.rawName.replace(LEADING_DROP_RE, '').trim();
  const { setsText } = split;
  if (!rawName) return null;

  const { exercise, confidence } = preferWeighted(
    matchExerciseName(rawName, exercises, memory, hasSeconds(setsText)),
    setsText,
    exercises,
  );
  const reading = readSets(setsText, exercise, rawName, unit, startsAsDrop);
  if (reading.unreadable && !/\d/.test(setsText)) return null;

  const writtenName = cleanSuggestedName(rawName);
  const hasExtraContext =
    exercise != null &&
    nameKey(writtenName) !== nameKey(exercise.name) &&
    writtenName.length >= 12;

  return {
    ...reading,
    id,
    rawLine,
    rawName,
    setsText,
    startsAsDrop,
    matchedExerciseId: exercise?.id ?? null,
    suggestedName: exercise?.name ?? writtenName,
    writtenName,
    confidence,
    noteHint: hasExtraContext ? writtenName : null,
    remarks: remarks.join(' · ') || null,
  };
}

function parseSingleExerciseLine(
  rawLine: string,
  id: string,
  context: NoteContext,
): ParsedWorkoutLine | null {
  const { line, remarks } = takeRemarks(canonicalTimes(rawLine.replace(DATE_INSIDE_LINE, ' ')));
  const setsFirst = splitSetsFirst(line);
  if (setsFirst) return buildLine(rawLine, id, setsFirst, remarks, context);

  // «20 push ups»: μόνο αν η υπόλοιπη γραμμή είναι γνωστή άσκηση («1 arm row 30kg» δεν είναι).
  const count = line.match(COUNT_FIRST);
  if (count && matchExerciseName(count[2]!, context.exercises, context.memory).exercise) {
    return buildLine(rawLine, id, { rawName: count[2]!, setsText: count[1]! }, remarks, context);
  }

  const split = splitNameAndSets(line);
  return split ? buildLine(rawLine, id, split, remarks, context) : null;
}

const SET_LABEL = /^(?:sets?|σετ)\s*\d+\s*[:.)–-]?\s*|^\d{1,2}\s*:\s+(?=\d)/iu;
const SET_WORDS =
  /(?<!\p{L})(?:kgs?|lbs?|κιλ(?:ά|α)|s|x|bw|bodyweight|reps?|max|amrap|fail(?:ure)?|to-failure|(?:rpe|rir)[\d.,]+)(?!\p{L})/giu;

/** Γραμμή με σκέτα σετ («80x8», «Set 2: 82.5 kg x 6»), χωρίς όνομα. `null` = δεν είναι. */
function setsOnly(line: string, unit: WeightUnit): string | null {
  const { line: times } = takeRemarks(canonicalTimes(line.replace(SET_LABEL, '')));
  const text = canonicalSets(times, unit);
  return /\d|max/i.test(text) && !/\p{L}/u.test(text.replace(SET_WORDS, ' ').replace(/\d+(?:kg|lb|s|x)+/gi, ' '))
    ? text
    : null;
}

/**
 * Χωρίζει ένα paste σε μία ή περισσότερες προπονήσεις ανά επικεφαλίδα ημερομηνίας
 * (π.χ. «Παρασκευή 27-11-2026», «Τρίτη 02-12-2026»). Αν δεν υπάρχει επικεφαλίδα
 * ημερομηνίας, επιστρέφει μία ενιαία συνεδρία με `fallbackDate`.
 */
export function parseWorkoutNoteSessions(
  text: string,
  exercises: Exercise[],
  unit: WeightUnit = 'kg',
  memory: ExerciseMemory = {},
  /** Η μέρα για ό,τι γράφτηκε χωρίς ημερομηνία. */
  fallbackDate?: string,
  today = toDay(new Date()),
): ParsedWorkoutSession[] {
  const defaultDate = fallbackDate ?? today;
  const context: NoteContext = { exercises, unit, memory };
  const rawLines = text
    .split(/\r?\n/)
    .flatMap(splitTrailingDate)
    .map(stripOuterWrapper)
    .filter(Boolean);

  const sessions: ParsedWorkoutSession[] = [];
  const written = new Map<string, number>();
  /**
   * Το id είναι το ίδιο το κείμενο, όχι η θέση του: όποιος διορθώσει μια γραμμή στην
   * προεπισκόπηση και μετά προσθέσει άλλη από πάνω, βρίσκει τη διόρθωση στη σωστή άσκηση.
   */
  const idOf = (what: string) => {
    const times = written.get(what) ?? 0;
    written.set(what, times + 1);
    return `${what}#${times}`;
  };
  const open = (date: string, dateHeader: ParsedDateHeader | null) => {
    const session = { id: idOf(`date ${dateHeader?.rawHeader ?? ''}`), date, dateHeader, lines: [] };
    sessions.push(session);
    return session;
  };
  const add = (line: ParsedWorkoutLine | null) => {
    if (line) (sessions[sessions.length - 1] ?? open(defaultDate, null)).lines.push(line);
  };

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i]!;
    const header = parseDateHeader(rawLine, today);
    if (header) {
      open(header.date, header);
      continue;
    }

    // Όνομα μόνο του, και τα σετ από κάτω του.
    if (!/\d/.test(rawLine)) {
      const under: string[] = [];
      while (i + 1 < rawLines.length) {
        const next = rawLines[i + 1]!;
        // Ημερομηνία με έτος είναι πάντα ημερομηνία· το «10/8» κάτω από όνομα είναι σετ.
        if (/\d{4}/.test(next) && parseDateHeader(next, today)) break;
        const sets = setsOnly(next, unit);
        if (sets == null) break;
        under.push(sets);
        i += 1;
      }
      if (under.length > 0) {
        const rawName = rawLine.replace(/[\s:–—-]+$/, '');
        const block = [rawLine, ...rawLines.slice(i + 1 - under.length, i + 1)].join('\n');
        add(buildLine(block, idOf(block), { rawName, setsText: under.join('; ') }, [], context));
        continue;
      }
    }

    for (const part of expandCompositeLine(rawLine, context)) {
      add(parseSingleExerciseLine(part, idOf(part), context));
    }
  }

  return sessions.filter((s) => s.lines.length > 0);
}

export function parseWorkoutNotes(
  text: string,
  exercises: Exercise[],
  unit: WeightUnit = 'kg',
  memory: ExerciseMemory = {},
): ParsedWorkoutLine[] {
  return parseWorkoutNoteSessions(text, exercises, unit, memory).flatMap((s) => s.lines);
}
