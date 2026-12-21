/**
 * Multi-exercise workout notes parser ("Quick Paste").
 *
 * Μετατρέπει ελεύθερες σημειώσεις προπόνησης (μία άσκηση ανά γραμμή, π.χ. από
 * Notes/Telegram/Notion) σε δομημένες ασκήσεις + σετ, με έξυπνο ταίριασμα στη
 * βιβλιοθήκη ασκήσεων του χρήστη (Ελληνικά + Αγγλικά + συντομογραφίες).
 *
 * Καθαρό module (χωρίς DB calls) — εύκολο στον έλεγχο και στο live preview.
 */

import type { Exercise, WeightUnit } from '@/lib/db/types';
import { parseQuickSets, type QuickSet } from './quickLog';

export type MatchConfidence = 'exact' | 'alias' | 'fuzzy' | 'memory' | 'none';

export interface ParsedWorkoutLine {
  id: string;
  rawLine: string;
  rawName: string;
  setsText: string;
  matchedExerciseId: string | null;
  suggestedName: string;
  confidence: MatchConfidence;
  sets: QuickSet[];
  /** Προαιρετική σημείωση από το κείμενο (π.χ. «Standing tall arms») αν η άσκηση ταίριαξε σε γενικότερη. */
  noteHint: string | null;
  /** Ασυνήθιστη τιμή (π.χ. 1100kg από χαμένο «+») — σημαδεύεται στο preview για έλεγχο. */
  hasSuspectValues: boolean;
  /** Βρέθηκαν αριθμοί αλλά κανένα έγκυρο σετ (π.χ. «80kg 0») — δείχνεται για διόρθωση, δεν αποθηκεύεται. */
  unreadable: boolean;
  /** Η άσκηση είναι hold (τα «reps» είναι δευτερόλεπτα). */
  isHold: boolean;
}

export interface DateHeaderWarning {
  kind: 'year_typo' | 'weekday_mismatch';
  rawYear?: number;
  fixedYear?: number;
}

export interface ParsedDateHeader {
  rawHeader: string;
  /** YYYY-MM-DD (με διόρθωση προφανούς τυπογραφικού έτους π.χ. 2926 → τρέχον έτος). */
  date: string;
  warnings: DateHeaderWarning[];
}

export interface ParsedWorkoutSession {
  id: string;
  date: string;
  dateHeader: ParsedDateHeader | null;
  lines: ParsedWorkoutLine[];
}

/** Μνήμη αντιστοιχίσεων: normalized όνομα σημείωσης → exercise id (από παλιότερες διορθώσεις). */
export type ExerciseMemory = Record<string, string>;

const SUSPECT_WEIGHT_KG = 350;
const SUSPECT_REPS = 100;
const SUSPECT_HOLD_SECONDS = 600;

/** Κανονικοποίηση για σύγκριση: πεζά, χωρίς τόνους (Ελληνικά/Λατινικά), χωρίς σημεία στίξης. */
export function normalizeExerciseText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[._/\\–—-]+/g, ' ')
    .replace(/[^a-z0-9\u0370-\u03ff\u1f00-\u1fff\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const WEEKDAY_TO_JS: Record<string, number> = {
  κυριακη: 0, κυρ: 0, sun: 0, sunday: 0,
  δευτερα: 1, δευ: 1, mon: 1, monday: 1,
  τριτη: 2, τρι: 2, tue: 2, tues: 2, tuesday: 2,
  τεταρτη: 3, τετ: 3, wed: 3, wednesday: 3,
  πεμπτη: 4, πεμ: 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  παρασκευη: 5, παρ: 5, fri: 5, friday: 5,
  σαββατο: 6, σαβ: 6, sat: 6, saturday: 6,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Αναγνωρίζει γραμμή-επικεφαλίδα ημερομηνίας (π.χ. «Παρασκευή 27-11-2026»,
 * «Τρίτη 02-12-2926», «2026-11-27», «Fri 27/11/2026») ώστε να μην διαβάζεται
 * σαν άσκηση και να χωρίζει πολλαπλές προπονήσεις σε ένα paste.
 */
export function parseDateHeader(
  rawLine: string,
  referenceYear = new Date().getFullYear(),
): ParsedDateHeader | null {
  const s = rawLine.trim().replace(/^[\s(•*-]+/, '').replace(/[\s):;]+$/, '').trim();
  if (!s || s.includes(':')) return null;

  // Προαιρετική μέρα της εβδομάδας στην αρχή (EL/EN).
  const tokens = s.split(/\s+/);
  let expectedWeekday: number | null = null;
  let datePart = s;
  if (tokens.length === 2) {
    const firstNorm = normalizeExerciseText(tokens[0]!);
    if (firstNorm in WEEKDAY_TO_JS) {
      expectedWeekday = WEEKDAY_TO_JS[firstNorm]!;
      datePart = tokens[1]!;
    }
  } else if (tokens.length > 2) {
    return null;
  }

  let day: number;
  let month: number;
  let year: number;

  const iso = datePart.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const dmy = datePart.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (dmy) {
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    const rawY = dmy[3];
    if (!rawY) {
      year = referenceYear;
    } else if (rawY.length === 2) {
      year = 2000 + Number(rawY);
    } else {
      year = Number(rawY);
    }
  } else {
    return null;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const warnings: DateHeaderWarning[] = [];
  if (year < 2000 || year > referenceYear + 1) {
    warnings.push({ kind: 'year_typo', rawYear: year, fixedYear: referenceYear });
    year = referenceYear;
  }

  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
    return null;
  }

  if (expectedWeekday != null && check.getDay() !== expectedWeekday) {
    warnings.push({ kind: 'weekday_mismatch' });
  }

  return {
    rawHeader: rawLine.trim(),
    date: `${year}-${pad2(month)}-${pad2(day)}`,
    warnings,
  };
}

/**
 * Γνωστές συντομογραφίες γυμναστηρίου & calisthenics → κανονικό όνομα αναζήτησης.
 * Τα κλειδιά είναι ήδη normalized. Το ταίριασμα ελέγχεται ενάντια στη βιβλιοθήκη
 * του χρήστη (seeded + custom) — ποτέ δεν «εφευρίσκει» ID που δεν υπάρχει.
 */
const ALIAS_RULES_SRC: Array<{ patterns: RegExp[]; targets: string[] }> = [
  {
    patterns: [/\bmu\b/, /\bmuscle\s*ups?\b/, /\bμασλ\s*απ/],
    targets: ['muscle up'],
  },
  {
    patterns: [
      /\bw\s*pull\s*ups?\b/,
      /\bwpu\b/,
      /\bweighted\s*pull\s*ups?\b/,
      /\bελξεισ\s*με\s*βαροσ/,
    ],
    targets: ['weighted pull ups', 'pull ups'],
  },
  {
    patterns: [/\bpull\s*ups?\b/, /\bμονοζυγο/, /\bελξεισ\b/],
    targets: ['pull ups', 'weighted pull ups'],
  },
  {
    patterns: [/\bchin\s*ups?\b/, /\bw\s*chin\s*ups?\b/],
    targets: ['chin ups'],
  },
  {
    patterns: [/\bw\s*dips?\b/, /\bweighted\s*dips?\b/],
    targets: ['weighted dips', 'dips'],
  },
  {
    patterns: [/\bring\s*dips?\b/],
    targets: ['ring dips', 'dips'],
  },
  {
    patterns: [/\bdips?\b/, /\bβυθισεις/],
    targets: ['dips', 'weighted dips'],
  },
  // Πριν το «bench», ώστε «Shoulder press dumbell στο bench» να μην πιάνει Bench Press.
  {
    patterns: [/\b(?:ohp|overhead\s*press)\b/],
    targets: ['overhead press', 'shoulder press'],
  },
  {
    patterns: [/\bmachine\s*shoulder\s*press\b/, /\bshrouded\s*pres\b/],
    targets: ['machine shoulder press', 'shoulder press', 'overhead press'],
  },
  {
    patterns: [/\b(?:db|dumbbells?|dumbells?)\s*shoulder\s*press\b/],
    targets: ['dumbbell shoulder press', 'shoulder press', 'overhead press'],
  },
  {
    patterns: [/\bshoulder\s*press\b/, /\bπιεσεις\s*ωμων/],
    targets: ['shoulder press', 'overhead press', 'dumbbell shoulder press'],
  },
  {
    patterns: [/\bincline\s*(?:db|dumbbells?|dumbells?)\s*(?:bench|press)\b/],
    targets: ['incline dumbbell press', 'incline bench press'],
  },
  {
    patterns: [/\bincline\s*(?:bench|press)?\b/, /\bεπικλινης/],
    targets: ['incline bench press'],
  },
  {
    patterns: [/\b(?:db|dumbbells?|dumbells?)\s*bench(?:\s*press)?\b/],
    targets: ['dumbbell bench press', 'bench press'],
  },
  {
    patterns: [/\bbench(?:\s*press)?\b/, /\bbp\b/, /\bπαγκος/],
    targets: ['bench press'],
  },
  {
    patterns: [/\bhammer\s*curls?\b/, /\bhamer\s*curls?\b/],
    targets: ['hammer curls', 'biceps curls'],
  },
  {
    patterns: [/\breverse\s*curls?\b/],
    targets: ['reverse curls'],
  },
  {
    patterns: [/\bpreacher\s*curls?\b/],
    targets: ['preacher curl', 'biceps curls'],
  },
  {
    patterns: [/\bbiceps?(?:\s*curls?)?\b/, /\bδικεφαλ/],
    targets: ['biceps curls'],
  },
  {
    patterns: [/\btriceps?\s*(?:pushdown|pressdown)\b/, /\bpushdowns?\b/],
    targets: ['triceps pushdown (cable)', 'triceps extension'],
  },
  {
    patterns: [/\btriceps?\s*one\s*arm\b/, /\bone\s*arm\s*(?:overhead\s*)?triceps?\b/],
    targets: ['overhead triceps extension (db, 1-arm)', 'triceps extension'],
  },
  {
    patterns: [/\btriceps?\s*two\s*arms?\b/, /\btwo\s*arms?\s*(?:overhead\s*)?triceps?\b/],
    targets: ['overhead triceps extension (db, 2-arm)', 'triceps extension'],
  },
  {
    patterns: [/\btriceps?\b/, /\btri\b/, /\bτρικεφαλ/],
    targets: ['triceps extension'],
  },
  {
    patterns: [/\b(?:forearm|wrist)\s*curls?\b/, /\bπηχ/],
    targets: ['forearm curls', 'cable wrist curl'],
  },
  {
    patterns: [/\bshadow\s*boxing\b/],
    targets: ['shadow boxing'],
  },
  {
    patterns: [/\b(?:planche|blanche|πλανς)/],
    targets: ['planche raise'],
  },
  {
    patterns: [/\b(?:fl|front\s*lever|sat)\b/],
    targets: ['front lever row'],
  },
  {
    patterns: [/\bseated\s*rows?\b/],
    targets: ['seated row', 'barbell row'],
  },
  {
    patterns: [/\bbarbell\s*rows?\b/, /\bbb\s*rows?\b/],
    targets: ['barbell row'],
  },
  {
    patterns: [/\brows?\b/, /\bκωπηλατικ/],
    targets: ['seated row', 'barbell row', 'front lever row'],
  },
  {
    patterns: [/\blat\s*pull\s*downs?\b/, /\blat\s*pulldown\b/],
    targets: ['lat pulldown'],
  },
  {
    patterns: [/\blateral\s*raises?\b/, /\bπλαγιες\s*αρσεις/],
    targets: ['lateral raise'],
  },
  {
    patterns: [/\bhspu\b/, /\bhandstand\s*push\s*ups?\b/],
    targets: ['handstand push ups'],
  },
  {
    patterns: [/\bpush\s*ups?\b/, /\bκαμψεις/],
    targets: ['push ups'],
  },
  // Ειδικές παραλλαγές squat ΠΡΙΝ το γενικό «squats» (αλλιώς Pistol/Front/Bulgarian/Sissy έπεφταν στο Back Squat).
  {
    patterns: [/\bpistol\s*squats?\b/],
    targets: ['pistol squat', 'weighted pistol squat'],
  },
  {
    patterns: [/\bfront\s*squats?\b/],
    targets: ['front squat'],
  },
  {
    patterns: [/\bbulgarian\s*(?:split\s*)?squats?\b/],
    targets: ['bulgarian split squat'],
  },
  {
    patterns: [/\bsissy\s*squats?\b/],
    targets: ['sissy squat'],
  },
  {
    patterns: [/\b(?:back\s*|weighted\s*)?squats?\b/, /\bκαθισματα/],
    targets: ['back squat'],
  },
  {
    patterns: [/\bback\s*extensions?\b/, /\bραχιαι/],
    targets: ['back extension'],
  },
  {
    patterns: [/\brdl\b/, /\bromanian\s*deadlift\b/],
    targets: ['romanian deadlift'],
  },
  {
    patterns: [/\b(?:dl|deadlifts?)\b/, /\bαρσεις\s*θανατου/],
    targets: ['deadlift'],
  },
  // Πριν από γενικά L-sit/abs ώστε «l sit raised» να μην πέφτει στο hold L-Sit.
  {
    patterns: [/\bl\s*sit\s*raises?d?\b/],
    targets: ['l sit raise'],
  },
  {
    patterns: [/\b(?:hanging\s*)?leg\s*raises?\b/],
    targets: ['hanging leg raise'],
  },
  {
    patterns: [/\babs\b/, /\bκοιλιακ/],
    targets: ['abs', 'hanging leg raise'],
  },
  {
    patterns: [/\bcalves\b/, /\bcalf\b/, /\bγαμπ/],
    targets: ['calf raise'],
  },
];

/**
 * Το `\b` της JS θεωρεί «γράμματα» μόνο τα ASCII — στα ελληνικά δεν ταιριάζει
 * ποτέ (έτσι οι ελληνικοί κανόνες παραπάνω δεν δούλευαν). Το αντικαθιστούμε με
 * Unicode όριο λέξης (lookarounds πάνω σε \p{L}\p{N}).
 */
const UNI_B = '(?:(?<![\\p{L}\\p{N}])(?=[\\p{L}\\p{N}])|(?<=[\\p{L}\\p{N}])(?![\\p{L}\\p{N}]))';
const ALIAS_RULES = ALIAS_RULES_SRC.map((rule) => ({
  targets: rule.targets,
  patterns: rule.patterns.map((re) => new RegExp(re.source.replace(/\\b/g, UNI_B).replace(/ς/g, 'σ'), 'u')),
}));

function stripOuterWrapper(line: string): string {
  let s = line.trim();
  // Strip bullet/numbering prefixes like "- ", "• ", "1. ", "(." from pasted notes.
  s = s.replace(/^(?:[-•*]\s+|\d+[.)]\s+|\(\.\s*)/, '').trim();
  // Strip unmatched trailing ")" if the line had no matching "(" (e.g. from wrapping the whole paste in parens).
  const opens = (s.match(/\(/g) ?? []).length;
  const closes = (s.match(/\)/g) ?? []).length;
  if (closes > opens && s.endsWith(')')) {
    s = s.slice(0, -1).trim();
  }
  return s;
}

/**
 * Προ-επεξεργασία γραμμής: φέρνει τις πολλές «ανθρώπινες» γραφές στη μορφή που
 * καταλαβαίνει ο quickLog parser. Δεν αγγίζει το όνομα της άσκησης.
 *   «15″ 12″ 10″» / «3x20s» → δευτερόλεπτα ως απλοί αριθμοί
 *   «80 κιλά» → 80kg · «4×8» → 4x8 · «5/5/4» → 5,5,4
 *   «3x5 @80» → 80kg 3x5 · «+20kg» → 20kg · «BW+10» → 10kg
 *   «3 sets of 8» / «3 σετ των 8» → 3x8 · «3x6 bw» → bw 3x6
 *   «… each / ανά πλευρά» → αφαιρείται
 */
export function normalizeNoteLine(line: string): string {
  let s = line;
  s = s.replace(/[×✕✖]/g, 'x');
  s = s.replace(/(\d)\s*(?:″|”|“|"|''|′′)/g, '$1');
  s = s.replace(/(\d)\s*(?:secs?|sec\.|seconds?|δευτ(?:ερόλεπτα|\.)?|s)(?![\p{L}\d])/giu, '$1');
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*(?:κιλά|κιλα|κιλό|κιλο|κ\.)(?![\p{L}\d])/giu, '$1kg');
  s = s.replace(/(\d)\s*kgs?\b/gi, '$1kg').replace(/(\d)\s*kilos?\b/gi, '$1kg');
  // 3x5 @80  →  80kg 3x5
  s = s.replace(/(\d+\s*x\s*\d+(?:[.,]\d+)?)\s*@\s*(\d+(?:[.,]\d+)?)(?:\s*(kg|lbs?))?/gi, (_m, sets: string, w: string, u?: string) => `${w}${u ?? 'kg'} ${sets}`);
  // BW+10 / bw +10kg → 10kg ·  +20kg → 20kg
  s = s.replace(/\b(?:bw|bodyweight)\s*\+\s*(\d+(?:[.,]\d+)?)(?:\s*(kg|lbs?))?/gi, (_m, w: string, u?: string) => `${w}${u ?? 'kg'}`);
  s = s.replace(/(^|\s)\+\s*(\d+(?:[.,]\d+)?\s*(?:kg|lbs?))/gi, '$1$2');
  // «3 sets of 8»
  s = s.replace(/(\d+)\s*(?:sets?|σετ)\s*(?:of|x|των|με)\s*(\d+(?:[.,]\d+)?)/giu, '$1x$2');
  // 5/5/4 → 5,5,4 (όχι ημερομηνίες/κλάσματα με κενά)
  s = s.replace(/(?<![\d/])(\d+(?:\/\d+){1,})(?![\d/])/g, (m) => m.replace(/\//g, ','));
  // each / per side
  s = s.replace(/\s+(?:each|per\s+side|ανά\s+πλευρά|ανα\s+πλευρα|\/side)\s*$/giu, '');
  // «… 3x6 bw» → «bw 3x6»
  s = s.replace(/^(.*?)\s+((?:\d+x)?\d[\d.,+x\s]*?)\s+(bw|bodyweight)\s*$/i, '$1 $3 $2');
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Χωρίζει μια γραμμή σε «όνομα άσκησης» + «σετ».
 * Ψάχνει το πρώτο `:` ή `;` έξω από παρενθέσεις (ώστε παρενθετικά σχόλια στο
 * όνομα όπως «Rows machine για sat(καλησθενικη άσκηση ):18kg 4xmax» να μένουν
 * στο όνομα). Αλλιώς χωρίζει στον πρώτο «αριθμητικό» όρο που ξεκινά μετά από
 * κενό (π.χ. «Bench 80kg 5+5», «Squat 100 5,5,5», «Έλξεις 4x8»).
 */
function splitNameAndSets(line: string): { rawName: string; setsText: string } | null {
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0 && (ch === ':' || ch === ';')) {
      const name = line.slice(0, i).trim();
      const rest = line.slice(i + 1).trim();
      if (name && rest) return { rawName: name, setsText: rest };
    }
  }

  const dashMatch = line.match(/^(.+?)\s+[–—]\s+(.+)$/);
  if (dashMatch && dashMatch[1] && dashMatch[2]) {
    return { rawName: dashMatch[1].trim(), setsText: dashMatch[2].trim() };
  }

  // Πρώτος αριθμός που ξεκινά token (μετά από κενό) έξω από παρένθεση.
  depth = 0;
  for (let i = 1; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0 && /\d/.test(ch) && /\s/.test(line[i - 1]!)) {
      const name = line.slice(0, i).trim();
      if (name.length > 1) return { rawName: name, setsText: line.slice(i).trim() };
    }
  }
  return null;
}

export function matchExerciseName(
  rawName: string,
  exercises: Exercise[],
  memory: ExerciseMemory = {},
): { exercise: Exercise | null; confidence: MatchConfidence; forceBodyweight: boolean } {
  const norm = normalizeExerciseText(rawName);
  const forceBodyweight = /\b(?:bw|bodyweight)\b/.test(norm);
  if (!norm) return { exercise: null, confidence: 'none', forceBodyweight };

  const active = exercises.filter((e) => !e.is_archived && e.deleted_at == null);
  const indexed = active.map((ex) => ({
    ex,
    norm: normalizeExerciseText(ex.name),
    tokens: normalizeExerciseText(ex.name).split(' ').filter(Boolean),
  }));

  // 0. Ό,τι έχει διορθώσει ο ίδιος ο χρήστης σε προηγούμενο paste.
  const remembered = memory[norm];
  if (remembered) {
    const hit = indexed.find((item) => item.ex.id === remembered);
    if (hit) return { exercise: hit.ex, confidence: 'memory', forceBodyweight };
  }

  // 1. Exact normalized match
  const exact = indexed.find((item) => item.norm === norm);
  if (exact) return { exercise: exact.ex, confidence: 'exact', forceBodyweight };

  // 2. Alias rules (handles abbreviations, Greek names, typos like Blanche → Planche Raise)
  // Προηγούνται τα exact matches σε όλα τα targets του κανόνα πριν από substring fallback
  // (ώστε «Πιέσεις ώμων» να προτιμά exact «Overhead Press» αντί για substring «Dumbbell Shoulder Press»).
  for (const rule of ALIAS_RULES) {
    if (rule.patterns.some((re) => re.test(norm))) {
      for (const target of rule.targets) {
        const exactHit = indexed.find((item) => item.norm === target);
        if (exactHit) return { exercise: exactHit.ex, confidence: 'alias', forceBodyweight };
      }
      for (const target of rule.targets) {
        const subHit = indexed.find((item) => item.norm.includes(target));
        if (subHit) return { exercise: subHit.ex, confidence: 'alias', forceBodyweight };
      }
    }
  }

  // 3. Substring / token overlap against user's exercise library
  const queryTokens = norm
    .split(' ')
    .filter((tok) => tok.length >= 2 && tok !== 'bw' && tok !== 'reps' && tok !== 'για');
  if (queryTokens.length === 0) return { exercise: null, confidence: 'none', forceBodyweight };

  let best: { ex: Exercise; score: number } | null = null;
  for (const item of indexed) {
    if (item.norm.includes(norm) || norm.includes(item.norm)) {
      const score = Math.min(item.norm.length, norm.length) / Math.max(item.norm.length, norm.length) + 0.5;
      if (!best || score > best.score) best = { ex: item.ex, score };
      continue;
    }
    const overlap = queryTokens.filter((qt) =>
      item.tokens.some((et) => et === qt || (qt.length >= 4 && (et.startsWith(qt) || qt.startsWith(et)))),
    ).length;
    if (overlap > 0) {
      const score = overlap / Math.max(item.tokens.length, 1);
      if (score >= 0.5 && (!best || score > best.score)) {
        best = { ex: item.ex, score };
      }
    }
  }

  if (best) return { exercise: best.ex, confidence: 'fuzzy', forceBodyweight };
  return { exercise: null, confidence: 'none', forceBodyweight };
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

/**
 * Όταν μια γραμμή έχει παρενθετικό drop/superset με ΔΕΥΤΕΡΗ άσκηση (με «:»), π.χ.
 * «Bicep curls:30kg 1+ fail + 20kg 8+6+5 (d set Με βαράκια ... για planche -reps:20 kg 4 reps)»,
 * τη σπάει σε δύο καθαρές γραμμές ώστε να καταχωρηθούν σωστά και οι δύο ασκήσεις.
 */
function expandCompositeLine(rawLine: string): string[] {
  const embedded: string[] = [];
  const main = rawLine.replace(
    /\(\s*((?:drop\s*sets?|dropsets?|d\.?\s*sets?|superset|ss)\b[^()]*?:\s*[^()]*\d[^()]*)\)/giu,
    (_m, inner: string) => {
      const cleaned = inner.trim();
      if (cleaned) embedded.push(cleaned);
      return '';
    },
  ).trim();
  const res: string[] = [];
  if (main) res.push(main);
  res.push(...embedded);
  return res;
}

/** Διαβάζει «σετ» για συγκεκριμένη άσκηση (ή null = άγνωστη) — κοινό για parse και inline διόρθωση. */
export function parseSetsForExercise(
  setsText: string,
  exercise: Exercise | null,
  unit: WeightUnit,
  forceBodyweight = false,
): QuickSet[] {
  const isHold = exercise?.default_unit === 'sec';
  // Αν τα σετ έχουν ρητό βάρος (π.χ. «Pistol squats me bw: 12,5 dumbell 3+2+2»),
  // το «bw» στο όνομα περιγράφει την κίνηση, δεν σβήνει το βάρος.
  const effectiveBw = forceBodyweight && !EXPLICIT_WEIGHT_HINT_RE.test(setsText);
  const weighted = effectiveBw || isHold
    ? false
    : exercise
      ? !exercise.is_bodyweight || exercise.is_weighted
      : true;
  return parseQuickSets(effectiveBw ? `bw ${setsText}` : setsText, weighted, unit);
}

/** Ύποπτα σετ: τεράστιο βάρος/reps/hold (χαμένο «+», κολλημένο ψηφίο) ή κανένα σετ. */
export function hasSuspectSets(sets: QuickSet[], isHold: boolean): boolean {
  return (
    sets.length === 0 ||
    sets.some(
      (s) =>
        (s.weightKg != null && s.weightKg > SUSPECT_WEIGHT_KG) ||
        (s.reps != null && s.reps > (isHold ? SUSPECT_HOLD_SECONDS : SUSPECT_REPS)),
    )
  );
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

function parseSingleExerciseLine(
  rawLine: string,
  lineId: string,
  exercises: Exercise[],
  unit: WeightUnit,
  memory: ExerciseMemory,
): ParsedWorkoutLine | null {
  const line = normalizeNoteLine(rawLine);
  const split = splitNameAndSets(line);
  if (!split) return null;

  const isDropLine = LEADING_DROP_RE.test(split.rawName);
  const rawName = isDropLine ? split.rawName.replace(LEADING_DROP_RE, '').trim() : split.rawName;
  const setsText = split.setsText;
  if (!rawName) return null;

  let match = matchExerciseName(rawName, exercises, memory);
  // Αν η γραμμή είναι Pull-ups ή Pistol Squat με ρητό πρόσθετο βάρος (π.χ. 40kg ή 12,5 dumbell),
  // προτίμησε τη weighted εκδοχή της αν υπάρχει στη βιβλιοθήκη του χρήστη.
  if (match.exercise && EXPLICIT_WEIGHT_HINT_RE.test(setsText)) {
    const matchedNorm = normalizeExerciseText(match.exercise.name);
    const weightedTarget =
      matchedNorm === 'pistol squat'
        ? 'weighted pistol squat'
        : matchedNorm === 'pull ups'
          ? 'weighted pull ups'
          : null;
    if (weightedTarget) {
      const weightedHit = exercises.find(
        (e) => !e.is_archived && e.deleted_at == null && normalizeExerciseText(e.name) === weightedTarget,
      );
      if (weightedHit) {
        match = { ...match, exercise: weightedHit };
      }
    }
  }

  const isHold = match.exercise?.default_unit === 'sec';

  // Hold ασκήσεις μετρούν δευτερόλεπτα· «15 12 10» δεν είναι βάρος 15kg.
  let sets = parseSetsForExercise(setsText, match.exercise, unit, match.forceBodyweight);
  if (isDropLine) {
    sets = applyLeadingDropSet(sets);
  }
  const looksNumeric = /\d/.test(setsText);
  if (sets.length === 0 && !looksNumeric) return null;

  const cleanedName = cleanSuggestedName(rawName);
  const hasExtraContext =
    match.exercise != null &&
    normalizeExerciseText(cleanedName) !== normalizeExerciseText(match.exercise.name) &&
    cleanedName.length >= 12;

  const hasSuspectValues = hasSuspectSets(sets, isHold);

  return {
    id: lineId,
    rawLine,
    rawName,
    setsText,
    matchedExerciseId: match.exercise?.id ?? null,
    suggestedName: match.exercise?.name ?? cleanedName,
    confidence: match.confidence,
    sets,
    noteHint: hasExtraContext ? cleanedName : null,
    hasSuspectValues,
    unreadable: sets.length === 0,
    isHold,
  };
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
  fallbackDate?: string,
  referenceYear?: number,
): ParsedWorkoutSession[] {
  const defaultDate = fallbackDate ?? new Date().toISOString().slice(0, 10);
  const refYear = referenceYear ?? (Number(defaultDate.slice(0, 4)) || new Date().getFullYear());
  const rawLines = text
    .split(/\r?\n/)
    .map(stripOuterWrapper)
    .filter(Boolean);

  const sessions: ParsedWorkoutSession[] = [];
  let current: ParsedWorkoutSession | null = null;
  let lineCounter = 0;

  for (const rawLine of rawLines) {
    const header = parseDateHeader(rawLine, refYear);
    if (header) {
      current = {
        id: `session-${sessions.length}`,
        date: header.date,
        dateHeader: header,
        lines: [],
      };
      sessions.push(current);
      continue;
    }

    const expanded = expandCompositeLine(rawLine);
    for (const part of expanded) {
      const parsed = parseSingleExerciseLine(part, `line-${lineCounter}`, exercises, unit, memory);
      lineCounter += 1;
      if (!parsed) continue;
      if (!current) {
        current = {
          id: `session-${sessions.length}`,
          date: defaultDate,
          dateHeader: null,
          lines: [],
        };
        sessions.push(current);
      }
      current.lines.push(parsed);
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
