import type { ExerciseInput } from '@/lib/db/queries';
import type { ExerciseCategory } from '@/lib/db/types';
import { nameWords } from './exerciseNames';

const has = (text: string, words: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'u').test(text);
/** Τα ελληνικά κλίνονται: αρκεί η αρχή της λέξης. */
const starts = (text: string, stems: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${stems})`, 'u').test(text);

const HOLD =
  'hold|plank|l ?sit|v ?sit|wall sit|handstand|lean|hang|flag|maltese|victorian|iron cross';
/** «Handstand walk», «plank tap»: κίνηση, όχι κράτημα. */
const MOVES =
  'push|pull|row|raise|press|walk|tap|curl|squat|jack|climber|kick|negative|rollout|clean|leg raise';
const BODYWEIGHT =
  'bw|bodyweight|muscle ?up|pull ?up|chin ?up|dip|push ?up|press ?up|planche|lever|handstand|hspu|pistol|inverted row|nordic|ab wheel|dragon flag|skin the cat|burpee|sit ?up|crunch|jump|toe to bar';

/**
 * Προεπιλογές για άσκηση που φτιάχνεται επί τόπου: το «Muscle Up» είναι σωματικό
 * βάρος, το «Planche lean» μετριέται σε δευτερόλεπτα. `hold` = οι σημειώσεις
 * γράφουν δευτερόλεπτα, οπότε δεν μαντεύουμε από το όνομα.
 */
export function inferExerciseDefaults(name: string, hold?: boolean): ExerciseInput {
  const n = nameWords(name).join(' ');
  const isHold = hold || (has(n, HOLD) && !has(n, MOVES));
  const isBodyweight =
    isHold || has(n, BODYWEIGHT) || starts(n, 'μονοζυγ|ελξ|βυθισ|καμψ|κατακορυφ');

  let category: ExerciseCategory = 'other';
  if (
    (has(n, 'squat|lunge|leg|calf|nordic|pistol|hip|glute|hamstring|quad') && !has(n, 'leg raise')) ||
    starts(n, 'καθισμα|ποδι|γαμπ|προβολ')
  ) {
    category = 'legs';
  } else if (
    has(n, 'bench|press|dip|push ?up|planche|tricep|chest|fly|hspu|handstand|shoulder|lateral') ||
    starts(n, 'παγκ|πιεσ|βυθισ|καμψ|τρικεφαλ|στηθ|ωμ|κατακορυφ')
  ) {
    category = 'push';
  } else if (
    has(
      n,
      'pull|pull ?up|pull ?down|chin ?up|row|muscle ?up|bicep|curl|lat|lever|deadlift|rdl|shrug|rear delt|hang',
    ) ||
    starts(n, 'μονοζυγ|ελξ|κωπηλατ|δικεφαλ|πλατ')
  ) {
    category = 'pull';
  } else if (
    has(n, 'ab|core|plank|l ?sit|v ?sit|sit ?up|crunch|hollow|oblique|flag|leg raise|twist') ||
    starts(n, 'κοιλιακ|σανιδ')
  ) {
    category = 'core';
  }

  return {
    name: name.trim(),
    category,
    movement_type: isHold ? 'skill' : 'compound',
    is_bodyweight: isBodyweight,
    is_weighted: !isHold,
    default_unit: isHold ? 'sec' : isBodyweight ? 'reps' : 'kg',
  };
}
