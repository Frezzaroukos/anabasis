/**
 * Ποια άσκηση εννοεί μια σημείωση. Δεν εφευρίσκει ποτέ άσκηση που δεν υπάρχει στη
 * βιβλιοθήκη, και προτιμά το «νέα άσκηση» από μια λάθος: το νέο φαίνεται στην
 * προεπισκόπηση, ενώ το λάθος χαλάει το ιστορικό και τα ρεκόρ μιας άλλης.
 */

import { nameKey, nameWords, normalizeExerciseText } from '@/lib/domain/exerciseNames';
import type { Exercise } from '@/lib/db/types';

export type MatchConfidence = 'exact' | 'alias' | 'fuzzy' | 'memory' | 'none';

/** Μνήμη αντιστοιχίσεων: normalized όνομα σημείωσης → exercise id (από παλιότερες διορθώσεις). */
export type ExerciseMemory = Record<string, string>;

export interface ExerciseMatch {
  exercise: Exercise | null;
  confidence: MatchConfidence;
  forceBodyweight: boolean;
}

interface AliasSource {
  patterns: RegExp[];
  /** Λέξεις που κάνουν την άσκηση ΑΛΛΗ: το «archer pull ups» δεν είναι Pull-ups. */
  not?: string;
  /** Με σειρά προτίμησης· κερδίζει η πρώτη που υπάρχει στη βιβλιοθήκη. */
  targets: string[];
}

const DB = '(?:db|dumbbells?|dumbells?)';
const HARDER = 'archer|assisted|band|banded|negatives?|jumping|explosive|typewriter|commando|(?:one|single|1) (?:arm|leg)';
const LEVER_STEPS = 'tuck|straddle|full|advanced|adv|half lay|hold|raises?|negatives?|(?:one|single|1) leg';

/**
 * Γνωστές συντομογραφίες γυμναστηρίου & calisthenics → κανονικό όνομα. Οι ειδικοί
 * κανόνες προηγούνται των γενικών. Τα patterns βλέπουν normalized κείμενο.
 */
const ALIASES: AliasSource[] = [
  // Έλξεις
  {
    patterns: [/\b(?:one|single|1) arm chin ups?\b/, /\boac\b/],
    not: 'assisted|band|banded|negatives?',
    targets: ['one arm chin up'],
  },
  {
    patterns: [/\bmu\b/, /\bmuscle ?ups?\b/, /\bμασλ απ/],
    not: `${HARDER}|rings?|transitions?|high pull`,
    targets: ['muscle up'],
  },
  {
    patterns: [/\b(?:australian|inverted) (?:pull ?ups?|rows?)\b/, /\b(?:ring|bodyweight|bw) rows?\b/, /\bαυστραλιαν/],
    targets: ['inverted rows'],
  },
  {
    patterns: [/\blat pull ?downs?\b/, /^(?:cable )?pull ?downs?$/, /\bελξεισ.*τροχαλ/],
    targets: ['lat pulldown'],
  },
  {
    patterns: [/\bw pull ?ups?\b/, /\bwpu\b/, /\bweighted pull ?ups?\b/, /\bελξεισ με βαροσ/],
    not: HARDER,
    targets: ['weighted pull ups', 'pull ups'],
  },
  {
    patterns: [/\bpull ?ups?\b/, /\bμονοζυγο/, /\bελξεισ\b/],
    not: `${HARDER}|l sit|scapular?|high|kipping|front lever|muscle`,
    targets: ['pull ups', 'weighted pull ups'],
  },
  {
    patterns: [/\bchin ?ups?\b/],
    not: `${HARDER}|l sit`,
    targets: ['chin ups'],
  },
  // Βυθίσεις
  {
    patterns: [/\bw dips?\b/, /\bweighted dips?\b/],
    targets: ['weighted dips', 'dips'],
  },
  {
    patterns: [/\brings? dips?\b/],
    not: HARDER,
    targets: ['ring dips'],
  },
  {
    patterns: [/\bdips?\b/, /\bβυθισεισ/],
    not: `${HARDER}|bench|straight bar|machine|korean|russian`,
    targets: ['dips', 'weighted dips'],
  },
  // Πιέσεις ώμων — πριν το «bench», ώστε «Shoulder press dumbell στο bench» να μην πιάνει Bench Press.
  {
    patterns: [/\b(?:ohp|overhead press|military press|strict press)\b/],
    targets: ['overhead press', 'shoulder press'],
  },
  {
    patterns: [/\bmachine shoulder press\b/, /\bshrouded pres\b/],
    targets: ['machine shoulder press', 'shoulder press', 'overhead press'],
  },
  {
    patterns: [new RegExp(`\\b${DB} shoulder press\\b`)],
    targets: ['dumbbell shoulder press', 'shoulder press', 'overhead press'],
  },
  {
    patterns: [/\bshoulder press\b/, /\bπιεσεισ ωμων/],
    not: 'landmine|(?:one|single|1) arm',
    targets: ['shoulder press', 'overhead press', 'dumbbell shoulder press'],
  },
  // Στήθος
  {
    patterns: [/\bclose grip bench\b/, /\bcgbp\b/],
    targets: ['close grip bench press'],
  },
  {
    patterns: [/\bmachine (?:chest|bench) press\b/, /\bchest press\b/],
    not: `incline|decline|${DB}`,
    targets: ['machine chest press'],
  },
  {
    patterns: [
      new RegExp(`\\bincline\\b.*\\b${DB}\\b.*\\b(?:bench|press)\\b`),
      new RegExp(`\\bincline (?:bench )?press\\b.*\\b${DB}\\b`),
    ],
    targets: ['incline dumbbell press', 'incline bench press'],
  },
  {
    patterns: [/\bincline (?:barbell )?(?:bench|press)\b/, /\bincline$/, /\bεπικλιν/],
    not: 'curls?|rows?|fly|flies|flyes|machine|smith',
    targets: ['incline bench press'],
  },
  {
    patterns: [new RegExp(`\\b(?:flat )?${DB} (?:bench|chest)(?: press)?\\b`), new RegExp(`\\bflat ${DB} press\\b`)],
    not: 'decline|rows?|fly|flies|flyes',
    targets: ['dumbbell bench press', 'bench press'],
  },
  {
    patterns: [/\bbench(?: press)?\b/, /\bbp\b/, /\bπαγκοσ/, /\bπιεσεισ (?:σε |στον )?παγκο/],
    not: 'decline|dips?|rows?|floor|board|spoto|reverse grip|jumps?|leg|hip|curls?|fly|flies|flyes|pull',
    targets: ['bench press'],
  },
  {
    patterns: [/\bcable (?:chest )?(?:fly|flys|flies|flyes|crossovers?)\b/, /\bcrossovers?\b/],
    targets: ['cable chest fly'],
  },
  {
    patterns: [new RegExp(`\\b(?:chest|pec|${DB}) (?:fly|flys|flies|flyes)\\b`), /\bανοιγματα\b/],
    not: 'machine|rear|reverse|incline|decline',
    targets: ['chest fly', 'dumbbell fly'],
  },
  // Χέρια
  {
    patterns: [/\bhamm?er curls?\b/],
    targets: ['hammer curls'],
  },
  {
    patterns: [/\breverse curls?\b/],
    targets: ['reverse curls'],
  },
  {
    patterns: [/\bpreacher curls?\b/],
    targets: ['preacher curl'],
  },
  {
    patterns: [new RegExp(`\\bincline (?:${DB} )?(?:biceps? )?curls?\\b`)],
    targets: ['incline dumbbell curl'],
  },
  {
    patterns: [/\bcable (?:biceps? )?curls?\b/],
    targets: ['cable biceps curl', 'biceps curls'],
  },
  {
    patterns: [/\bseated (?:leg|hamstring) curls?\b/],
    targets: ['seated leg curl'],
  },
  {
    patterns: [/\b(?:leg|hamstring) curls?\b/],
    not: 'standing|nordic|(?:one|single|1) leg',
    targets: ['leg curl', 'lying leg curl'],
  },
  {
    patterns: [/\bnordics?\b/],
    targets: ['nordic curl'],
  },
  {
    patterns: [/\b(?:forearm|wrist) curls?\b/, /\bπηχ/],
    targets: ['forearm curls', 'cable wrist curl'],
  },
  {
    patterns: [/\bbiceps?\b/, /\bcurls?\b/, /\bδικεφαλ/],
    not: 'neck|concentration|spider|zottman|jefferson|finger|bayesian|drag|stretch',
    targets: ['biceps curls'],
  },
  {
    patterns: [/\btriceps? (?:cable |rope )?(?:push|press) ?downs?\b/, /\bpush ?downs?\b/],
    targets: ['triceps pushdown (cable)', 'triceps extension'],
  },
  {
    patterns: [/\btriceps? one arm\b/, /\bone arm (?:overhead )?triceps?\b/],
    not: 'cable|kickbacks?|τροχαλ\\p{L}*',
    targets: ['overhead triceps extension (db, 1-arm)', 'triceps extension'],
  },
  {
    patterns: [/\btriceps? two arms?\b/, /\btwo arms? (?:overhead )?triceps?\b/],
    not: 'cable|kickbacks?|τροχαλ\\p{L}*',
    targets: ['overhead triceps extension (db, 2-arm)', 'triceps extension'],
  },
  {
    patterns: [/\btriceps?\b/, /\btri\b/, /\bτρικεφαλ/],
    not: 'kickbacks?|push ?ups?|stretch',
    targets: ['triceps extension'],
  },
  {
    patterns: [/\bshadow boxing\b/],
    targets: ['shadow boxing'],
  },
  // Μοχλοί: οι δικές του γραφές («… για planche», «… για sat») δείχνουν τις δυναμικές ασκήσεις.
  {
    patterns: [/\b(?:planche|blanche|πλανσ)/],
    not: `${LEVER_STEPS}|lean|leans|push ?ups?|press|pseudo`,
    targets: ['planche raise'],
  },
  {
    patterns: [/\b(?:fl|front lever|sat)\b/],
    not: `${LEVER_STEPS}|pull ?ups?`,
    targets: ['front lever row'],
  },
  // Κωπηλατικές
  {
    patterns: [new RegExp(`\\b(?:one|single|1) arm (?:${DB} |kb |kettlebell )?rows?\\b`), new RegExp(`\\b${DB} rows?\\b`)],
    not: 'cable|machine|upright|incline|chest supported|seal',
    targets: ['one arm dumbbell row'],
  },
  {
    patterns: [/\bt ?bar\b/],
    targets: ['t bar row'],
  },
  {
    patterns: [/\b(?:cable|seated|low|machine) (?:cable )?rows?\b/, /\brows? (?:cable|machine)\b/],
    not: 'high|upright|(?:one|single|1) arm',
    targets: ['seated row', 'seated cable row'],
  },
  {
    patterns: [/\b(?:barbell|bb|bent over) (?:barbell |bb )?rows?\b/],
    targets: ['barbell row'],
  },
  {
    patterns: [/\brows?\b/, /\bκωπηλατικ/],
    not: 'upright|meadows|pendlay|seal|chest supported|landmine|gorilla|renegade|high|plank|ergometer',
    targets: ['seated row', 'barbell row', 'front lever row'],
  },
  // Ώμοι
  {
    patterns: [/\b(?:lateral|side) raises?\b/, /\bπλαγιεσ (?:αρσεισ|εκτασεισ)/],
    not: 'cable|leg|rear|front',
    targets: ['lateral raise'],
  },
  {
    patterns: [/\brear delts?\b/, /\breverse (?:fly|flys|flies|flyes)\b/],
    not: 'rows?|cable',
    targets: ['rear delt fly', 'rear delt cable fly'],
  },
  // Κάμψεις
  {
    patterns: [/\bhspu\b/, /\bhandstand push ?ups?\b/],
    not: `${HARDER}|wall|pike`,
    targets: ['handstand push ups'],
  },
  {
    patterns: [/\bpush ?ups?\b/, /\bpress ups?\b/, /\bκαμψεισ/],
    not: `${HARDER}|diamond|rings?|decline|incline|pike|pseudo|planche|knee|wall|weighted|clap|clapping|hindu|spiderman|deficit|close grip|handstand|sphinx|superman|plank`,
    targets: ['push ups'],
  },
  // Πόδια
  {
    patterns: [/\bpistol squats?\b/, /\bpistols\b/],
    not: 'assisted|band|banded|negatives?',
    targets: ['pistol squat', 'weighted pistol squat'],
  },
  {
    patterns: [/\bfront squats?\b/],
    targets: ['front squat'],
  },
  {
    patterns: [/\bbulgarian (?:split )?squats?\b/, /\bbulgarians\b/, /\bbss\b/],
    targets: ['bulgarian split squat'],
  },
  {
    patterns: [/\bsissy squats?\b/],
    targets: ['sissy squat'],
  },
  {
    patterns: [/\b(?:bodyweight|bw|air) squats?\b/],
    not: 'jump|jumping|split',
    targets: ['bodyweight squat'],
  },
  {
    patterns: [/\bsquats?\b/, /\bκαθισματα/],
    not: 'goblet|split|hack|jump|jumping|box|overhead|zercher|sumo|wall|shrimp|cossack|belt|landmine|hindu|(?:one|single|1) leg',
    targets: ['back squat'],
  },
  {
    patterns: [/\blunges?\b/, /\bπροβολεσ\b/],
    not: 'reverse|jump|jumping|side|lateral|curtsy',
    targets: ['lunges'],
  },
  {
    patterns: [/\bleg press\b/, /\bπρεσα\b/],
    not: '(?:one|single|1) leg',
    targets: ['leg press'],
  },
  {
    patterns: [/\bleg extensions?\b/, /\bεκτασεισ (?:ποδιων|τετρακεφαλ)/],
    not: '(?:one|single|1) leg',
    targets: ['leg extension'],
  },
  {
    patterns: [/\b(?:back|hyper) ?extensions?\b/, /\bραχιαι/],
    targets: ['back extension'],
  },
  {
    patterns: [/\brdls?\b/, /\bromanian deadlifts?\b/],
    not: '(?:one|single|1) leg',
    targets: ['romanian deadlift'],
  },
  {
    patterns: [/\b(?:dl|deadlifts?)\b/, /\bαρσεισ θανατου/],
    not: 'sumo|deficit|trap bar|hex bar|rack|stiff|snatch|block|suitcase|(?:one|single|1) leg',
    targets: ['deadlift'],
  },
  {
    patterns: [/\bcalves\b/, /\bcalf\b/, /\bγαμπ/],
    not: 'stretch',
    targets: ['calf raise'],
  },
  // Κορμός — πριν από γενικά L-sit/abs ώστε «l sit raised» να μην πέφτει στο hold L-Sit.
  {
    patterns: [/\bl sit raises?d?\b/],
    targets: ['l sit raise'],
  },
  {
    patterns: [/\b(?:hanging )?leg raises?\b/],
    not: 'lying|side|floor',
    targets: ['hanging leg raise'],
  },
  {
    patterns: [/\babs\b/, /\bκοιλιακ/],
    targets: ['abs'],
  },
  {
    patterns: [/\bab (?:wheel|roller|rollouts?)\b/],
    targets: ['ab wheel rollout'],
  },
  {
    patterns: [/\b(?:t2b|ttb)\b/],
    targets: ['toes to bar'],
  },
  {
    patterns: [/\bplanks?\b/, /\bσανιδα/],
    not: 'side|reverse|weighted|up|jacks?|shoulder|walk|taps?|rows?|πλαγια',
    targets: ['plank'],
  },
  {
    patterns: [/\bhandstands?\b/, /\bκατακορυφοσ/],
    not: 'push|walks?|walking|press|taps?|shoulder|kicks?|negatives?|wall|chest|(?:one|single|1) arm',
    targets: ['handstand'],
  },
  {
    patterns: [/^(?:bar )?hangs?$/],
    targets: ['dead hang'],
  },
  {
    patterns: [/\bfarmers?\b/],
    targets: ['farmer carry'],
  },
];

/**
 * Το `\b` της JS θεωρεί «γράμματα» μόνο τα ASCII — στα ελληνικά δεν ταιριάζει ποτέ.
 * Το αντικαθιστούμε με Unicode όριο λέξης.
 */
const UNI_B = '(?:(?<![\\p{L}\\p{N}])(?=[\\p{L}\\p{N}])|(?<=[\\p{L}\\p{N}])(?![\\p{L}\\p{N}]))';
const unicodeWords = (source: string) => new RegExp(source.replace(/\\b/g, UNI_B), 'u');

const ALIAS_RULES = ALIASES.map((rule) => ({
  patterns: rule.patterns.map((re) => unicodeWords(re.source)),
  not: rule.not ? unicodeWords(`\\b(?:${rule.not})\\b`) : null,
  targets: rule.targets.map((target) => ({ key: nameKey(target), norm: normalizeExerciseText(target) })),
}));

/** Λέξεις που περιγράφουν τον τρόπο, όχι άλλη άσκηση. */
const NEUTRAL = new Set(
  (
    'barbell bb dumbbell dumbell db cable machine smith kettlebell kb ez bar rope strict slow heavy light ' +
    'wide narrow grip standing seated lying hanging kneeling alternating pause paused tempo bw bodyweight ' +
    'the with on at in a my rep reps set full rom flat με me στο στη στην στον για το τη την τα'
  ).split(' '),
);

interface IndexedExercise {
  ex: Exercise;
  norm: string;
  key: string;
  sorted: string;
  core: string;
  neutral: string[];
}

function describe(name: string): Omit<IndexedExercise, 'ex'> {
  const words = nameWords(name);
  const essential = words.filter((w) => !NEUTRAL.has(w));
  return {
    norm: normalizeExerciseText(name),
    key: words.join(''),
    sorted: [...words].sort().join(' '),
    core: essential.join(''),
    neutral: words.filter((w) => NEUTRAL.has(w)),
  };
}

const indexes = new WeakMap<Exercise[], IndexedExercise[]>();

function indexOf(exercises: Exercise[]): IndexedExercise[] {
  let index = indexes.get(exercises);
  if (!index) {
    index = exercises
      .filter((e) => !e.is_archived && e.deleted_at == null)
      // Στα ίσα κερδίζει η δική σου άσκηση: εκεί είναι το ιστορικό σου.
      .sort((a, b) => Number(a.user_id === null) - Number(b.user_id === null))
      .map((ex) => ({ ex, ...describe(ex.name) }));
    indexes.set(exercises, index);
  }
  return index;
}

/** Ένα λάθος πάτημα: γράμμα που λείπει, περισσεύει, άλλαξε ή αντιμετατέθηκε με το διπλανό. */
function oneSlip(a: string, b: string): boolean {
  if (a === b) return true;
  // Τα τυπογραφικά σπάνια πέφτουν στο πρώτο γράμμα: «hack squat» δεν είναι «back squat».
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 7 || a[0] !== b[0]) return false;
  let start = 0;
  while (a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const leftA = a.slice(start, endA + 1);
  const leftB = b.slice(start, endB + 1);
  return (
    (leftA.length <= 1 && leftB.length <= 1) ||
    (leftA.length === 2 && leftB === leftA[1]! + leftA[0]!)
  );
}

export function matchExerciseName(
  rawName: string,
  exercises: Exercise[],
  memory: ExerciseMemory = {},
  /** Γράφτηκαν δευτερόλεπτα: μια άσκηση με επαναλήψεις θα ήταν λάθος μαντεψιά. */
  hold = false,
): ExerciseMatch {
  const wanted = describe(rawName);
  const forceBodyweight = /\b(?:bw|bodyweight)\b/.test(wanted.norm);
  const found = (exercise: Exercise, confidence: MatchConfidence): ExerciseMatch => ({
    exercise,
    confidence,
    forceBodyweight,
  });
  const none: ExerciseMatch = { exercise: null, confidence: 'none', forceBodyweight };
  if (!wanted.norm) return none;

  const index = indexOf(exercises);

  // 0. Ό,τι έχει διορθώσει ο ίδιος ο χρήστης σε προηγούμενο paste.
  const remembered = memory[wanted.norm];
  if (remembered) {
    const hit = index.find((item) => item.ex.id === remembered);
    if (hit) return found(hit.ex, 'memory');
  }

  // 1. Ίδιο όνομα, και μετά ίδιες λέξεις: «Hack squats», «Bench press (dumbbell)».
  const exact =
    index.find((item) => item.norm === wanted.norm) ??
    index.find((item) => item.key === wanted.key) ??
    index.find((item) => item.sorted === wanted.sorted);
  if (exact) return found(exact.ex, 'exact');

  const candidates = hold ? index.filter((item) => item.ex.default_unit === 'sec') : index;

  // 2. Συντομογραφίες, ελληνικά ονόματα, γνωστές γραφές. Πρώτα όλοι οι στόχοι του
  // κανόνα ακριβώς, μετά με όνομα που μόνο προσθέτει τρόπο («Lat Pulldown (Cable)»).
  for (const rule of ALIAS_RULES) {
    if (!rule.patterns.some((re) => re.test(wanted.norm)) || rule.not?.test(wanted.norm)) continue;
    for (const target of rule.targets) {
      const hit = candidates.find((item) => item.key === target.key);
      if (hit) return found(hit.ex, 'alias');
    }
    for (const target of rule.targets) {
      const hit = candidates.find((item) => item.core === target.key && item.neutral.length > 0);
      if (hit) return found(hit.ex, 'alias');
    }
  }

  // 3. Ίδια άσκηση με άλλον τρόπο ή με ένα λάθος πάτημα. Αν και οι δύο λένε τρόπο και
  // δεν συμφωνούν («dumbbell …» με «barbell …»), είναι άλλη άσκηση.
  if (!wanted.core) return none;
  const close = candidates
    .filter((item) => item.core !== '' && oneSlip(item.core, wanted.core))
    .filter((item) => {
      const extra = wanted.neutral.filter((w) => !item.neutral.includes(w));
      const missing = item.neutral.filter((w) => !wanted.neutral.includes(w));
      return extra.length === 0 || missing.length === 0;
    })
    .sort((a, b) => Number(b.core === wanted.core) - Number(a.core === wanted.core) || a.neutral.length - b.neutral.length)[0];
  return close ? found(close.ex, 'fuzzy') : none;
}
