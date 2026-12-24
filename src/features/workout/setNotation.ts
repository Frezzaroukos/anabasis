import type { WeightUnit } from '@/lib/db/types';

/**
 * Ο ίδιος κόπος γράφεται με δέκα τρόπους: «3×8», «3 σετ των 8», «8-8-8», «80kg*8»,
 * «3x8 @80», «1:30». Εδώ γίνονται όλοι ένας, αυτός που διαβάζει το quickLog:
 * βάρος με μονάδα, μετά επαναλήψεις· δευτερόλεπτα ως «10s».
 */

const NUM = '\\d+(?:[.,]\\d+)?';
const END = '(?![\\p{L}\\d])';
const REST = '(?:rest|διάλειμμα|διαλειμμα|ανάπαυση|αναπαυση)';

const value = (text: string) => Number(text.replace(',', '.'));
const re = (source: string, flags = 'giu') => new RegExp(source, flags);

const TIMES = re('[×✕✖]');
const TIMES_BETWEEN_NUMBERS = re('(\\d|kgs?|lbs?)\\s*[χΧхХ*]\\s*(?=\\d|max)');
const MINUTES_AND_SECONDS = re(`(\\d{1,2})\\s*(?:['′]|m(?:in)?\\s?)\\s*([0-5]?\\d)\\s*(?:''|["″”]|′′|s(?:ec)?)${END}`);
const CLOCK = re('(?<![\\d:])(\\d{1,2}):([0-5]\\d)(?![\\d:])');
const MINUTES = re(`(${NUM})\\s*(?:min(?:s|utes?)?|λεπτ(?:ά|α|ό|ο)|['′])(?!['′])${END}`);
const SECONDS = re(`(\\d)\\s*(?:''|′′|[″”“"]|(?:secs?|seconds?|δευτ(?:ερόλεπτα|ερολεπτα)?|s)${END}\\.?)`);

/** Χρόνοι σε δευτερόλεπτα και κοινό σύμβολο για το «επί». */
export function canonicalTimes(line: string): string {
  return line
    .replace(TIMES, 'x')
    .replace(TIMES_BETWEEN_NUMBERS, '$1x')
    .replace(MINUTES_AND_SECONDS, (_m, min: string, sec: string) => `${value(min) * 60 + value(sec)}s`)
    .replace(CLOCK, (_m, min: string, sec: string) => `${value(min) * 60 + value(sec)}s`)
    .replace(MINUTES, (_m, min: string) => `${Math.round(value(min) * 60)}s`)
    .replace(SECONDS, '$1s');
}

const REMARKS = [
  re(`[,;]?\\s*\\(?\\s*(${REST}\\s*:?\\s*(?:\\d+\\s*[-–]\\s*)?\\d+\\s*s?)${END}\\s*\\)?`),
  re(`[,;]?\\s*\\(?\\s*(\\d+\\s*s\\s*(?:of\\s+)?${REST}(?:\\s+between\\s+sets)?)${END}\\s*\\)?`),
  re('[,;]?\\s*\\(?\\s*(tempo\\s*:?\\s*\\d(?:[-–x]?\\d){1,3})(?!\\d)\\s*\\)?'),
  // «(3s pause)», «(5s negative)»: χρόνος μαζί με λέξη. Σκέτο «(20s)» είναι σετ.
  re('\\(([^()]*\\d\\s*s(?!\\p{L})[^()]*\\p{L}{3,}[^()]*|[^()]*\\p{L}{3,}[^()]*\\d\\s*s(?!\\p{L})[^()]*)\\)'),
];

/** Βγάζει από τη γραμμή ό,τι έχει αριθμούς χωρίς να είναι σετ: διάλειμμα, ρυθμό, παύσεις. */
export function takeRemarks(line: string): { line: string; remarks: string[] } {
  const remarks: string[] = [];
  let rest = line;
  for (const pattern of REMARKS) {
    rest = rest.replace(pattern, (_m, remark: string) => {
      remarks.push(remark.replace(/\s+/g, ' ').trim());
      return ' ';
    });
  }
  return { line: rest.trim(), remarks };
}

const WEIGHT_UNIT = '(?:kgs?|kilos?|κιλ(?:ά|α|ό|ο)|κ\\.?)';
const KILOS = re(`(\\d)\\s*${WEIGHT_UNIT}(?!\\p{L})`);
const POUNDS = re('(\\d)\\s*lbs?(?=x|(?!\\p{L}))');
const HAS_WEIGHT = re(`${NUM}(?:kg|lb)`, 'iu');
const SETS = '(?:sets?|σετ|rounds?|γύρ(?:ος|οι|ους|ο)|γυρ(?:ος|οι|ους|ο))';
const MULTIPLE_SETS = re(
  `(?:x\\s*)?(\\d+)\\s*${SETS}\\s*(?:of|x|των|με|από|απο|by|/)?\\s*(${NUM}s?)(?![\\d.,]|\\s*(?:kg|lb))`,
);
const COUNT_BEFORE_LIST = re(`(?<![\\d.,x])\\d+\\s*${SETS}\\s*:?\\s*(?=\\d+\\s*[,+/-]\\s*\\d)`);
/** «1 round», «3 γύροι» χωρίς επαναλήψεις: όσες βγήκαν. */
const ROUNDS = re(`(?<![\\d.,x])(\\d+)\\s*(?:rounds?|γύρ(?:ος|οι|ους|ο)|γυρ(?:ος|οι|ους|ο))(?!\\p{L})(?!\\s*\\d)`);
/** «+ 6 χωρίς βάρος», «+ 1 round with no dumbbells»: δικά του σετ, με το σώμα. */
const WITHOUT_WEIGHT = re(
  '[+,;]\\s*([^+,;()]*?\\d[^+,;()]*?)\\s*(?:(?:with|με|me)\\s+)?(?:no|without|χωρίς|χωρις)\\s+(?:any\\s+)?(?:weights?|dumb?bells?|kilos?|kg|βάρος|βαρος|βάρη|βαρη|κιλά|κιλα|βαράκια|βαρακια|αλτήρες|αλτηρες)(?!\\p{L})',
);
const REPS_BY_SETS = re('(\\d+)\\s*(?:reps?|επ\\p{L}*\\.?)?\\s*(?:x|for|για)\\s*(\\d+)\\s*(?:sets?|σετ)(?!\\p{L})');
const PAIR_OF_DUMBBELLS = re(`(?<![\\d.,x]\\s*)2\\s*x\\s*(${NUM}(?:kg|lb))(?=.*\\d)`);
const TO_FAILURE = re('\\s*(?:to|till|until|μέχρι|μεχρι)\\s+(?:failure|fail|αποτυχία|αποτυχια)(?!\\p{L})');
const WEIGHT_SLASH_REPS = re(`(?<![\\d/])(${NUM})/(\\d+)(?![\\d/])`);
const DASHED = re('(?<![\\d.,x-])\\d+(?:[.,]5)?(?:\\s*[-–—]\\s*\\d+(?:[.,]5)?)+(?!\\s*[\\d.,x-]|\\p{L})');

function dashedReps(match: string): string {
  const reps = match.split(/\s*[-–—]\s*/);
  // Το «8-10» είναι στόχος από-έως, όχι δύο σετ· το «10-8» και το «8-8-8» είναι σετ.
  return reps.length === 2 && value(reps[1]!) > value(reps[0]!) ? match : reps.join(',');
}

export function canonicalSets(input: string, unit: WeightUnit = 'kg'): string {
  let s = canonicalTimes(input);
  s = s.replace(KILOS, '$1kg').replace(POUNDS, '$1lb').replace(/(\d(?:kg|lb))x\s*(?=\d|max)/gi, '$1 x');
  s = s.replace(re(`@?\\s*${NUM}\\s*%`), ' ');
  s = s.replace(re(`@?\\s*(rpe|rir)\\s*[:=]?\\s*(${NUM})`), ' $1$2 ');
  s = s.replace(re(`(?<![\\d.,x])(${NUM})\\s*(rpe|rir)${END}`), ' $2$1 ');
  s = s.replace(TO_FAILURE, ' to-failure');
  s = s.replace(REPS_BY_SETS, '$2x$1').replace(COUNT_BEFORE_LIST, '').replace(MULTIPLE_SETS, '$1x$2');
  s = s.replace(ROUNDS, '$1xmax').replace(WITHOUT_WEIGHT, '; bw $1');
  // «@8» δίπλα σε γραμμένο βάρος είναι RPE, όχι οκτώ κιλά.
  if (HAS_WEIGHT.test(s)) s = s.replace(re(`@\\s*((?:10|[5-9])(?:[.,]5)?)(?![\\d.,]|\\s*(?:kg|lb))`), ' rpe$1 ');
  // Πρώτα το βάρος: «3x5 @80», «3x5x100kg», «5x100kg».
  s = s.replace(re(`(\\d+\\s*x\\s*${NUM})\\s*@\\s*(${NUM})(kg|lb)?`), (_m, sets: string, w: string, u?: string) => `${w}${u ?? unit} ${sets}`);
  s = s.replace(PAIR_OF_DUMBBELLS, '$1');
  s = s.replace(re(`(?<![\\d.,x]\\s*)(\\d+\\s*x\\s*\\d+)\\s*x\\s*(${NUM}(?:kg|lb))`), '$2 $1');
  s = s.replace(re(`(?<![\\d.,x]\\s*)(\\d+)\\s*x\\s*(${NUM}(?:kg|lb))`), '$2 $1');
  // Πρόσθετο βάρος: «BW+10», «+20kg», «+20 3x5».
  s = s.replace(re(`(?<!\\p{L})(?:bw|bodyweight)\\s*\\+\\s*(${NUM})(kg|lb)?`), (_m, w: string, u?: string) => `${w}${u ?? unit}`);
  s = s.replace(re(`(^|\\s)\\+\\s*(${NUM}(?:kg|lb))`), '$1$2');
  s = s.replace(re(`^\\s*\\+\\s*(${NUM})(?=\\s*x\\s*\\d|\\s+\\d)`), `$1${unit}`);
  s = s.replace(re('(\\d+)s\\s*x\\s*(\\d{1,2})(?![\\d.,s])'), '$2x$1s');
  s = s.replace(WEIGHT_SLASH_REPS, (m, w: string, reps: string) =>
    value(w) > 20 && value(w) > value(reps) ? `${w}x${reps}` : m,
  );
  s = s.replace(re('(?<![\\d/])\\d+(?:/\\d+)+(?![\\d/])'), (m) => m.replace(/\//g, ','));
  s = s.replace(/(\d(?:kg|lb))\s*-\s*(?=\d)/gi, '$1 ');
  s = s.replace(DASHED, dashedReps);
  s = s.replace(re('\\s+(?:each(?:\\s+(?:side|arm|leg))?|per\\s+(?:side|arm|leg)|ανά\\s+πλευρά|ανα\\s+πλευρα|/side)\\s*$'), '');
  s = s.replace(re(`^(.*?)((?:\\d+x)?\\d[\\d.,+x\\s]*?)\\s+(bw|bodyweight)\\s*$`), '$1$3 $2');
  return s.replace(/\s+/g, ' ').trim();
}

const HAS_SECONDS = re('\\ds(?![\\p{L}\\d])', 'iu');

/** Γράφτηκαν δευτερόλεπτα; Τότε είναι κράτημα, όχι επαναλήψεις. */
export function hasSeconds(sets: string): boolean {
  return HAS_SECONDS.test(canonicalTimes(sets));
}
