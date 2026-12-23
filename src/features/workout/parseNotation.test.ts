import { describe, expect, it } from 'vitest';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import { parseWorkoutNotes, parseWorkoutNoteSessions } from './parseWorkoutNotes';

/**
 * Όσα γράφει κάποιος που μόλις ήρθε, με μόνη βιβλιοθήκη τις έτοιμες ασκήσεις.
 * Κάθε σετ: «κιλά×επαναλήψεις», «×8» χωρίς βάρος, «10s» κράτημα, «×max».
 */
function read(text: string): string[] {
  return parseWorkoutNotes(text, SEED_EXERCISES, 'kg').map((line) => {
    const name =
      SEED_EXERCISES.find((e) => e.id === line.matchedExerciseId)?.name ?? `+${line.suggestedName}`;
    const sets = line.sets.map((s) => {
      const work = s.reps ?? 'max';
      const load = s.weightKg == null ? '' : Math.round(s.weightKg * 10) / 10;
      return line.isHold ? `${load}${work}s` : `${load}×${work}`;
    });
    return `${name}: ${sets.join(' ')}`;
  });
}

const twice = (s: string) => `${s} ${s}`;
const thrice = (s: string) => `${s} ${s} ${s}`;

describe('notes: which exercise', () => {
  it.each([
    // Στατικά: τα δευτερόλεπτα δεν γίνονται ποτέ επαναλήψεις άλλης άσκησης.
    ['Front lever 3x10s', `Front Lever: ${thrice('10s')}`],
    ['Tuck front lever 3x12s', `+Tuck front lever: ${thrice('12s')}`],
    ['Advanced tuck planche 3x8s', `+Advanced tuck planche: ${thrice('8s')}`],
    ['Planche 3x5s', `Planche: ${thrice('5s')}`],
    ['Planche lean 3x20s', `Planche Lean: ${thrice('20s')}`],
    ['Handstand 3x30s', `Handstand: ${thrice('30s')}`],
    ['Human flag 3x5s', `Human Flag: ${thrice('5s')}`],
    ['V-sit 3x6s', `V-Sit: ${thrice('6s')}`],
    ['L-sit 3x15s', `L-Sit: ${thrice('15s')}`],
    ['Dead hang 3x45s', `Dead Hang: ${thrice('45s')}`],
    ['Jump rope 3x60s', `+Jump rope: ${thrice('60s')}`],
    // Παραλλαγές: άλλη άσκηση, όχι η γνωστή της οικογένειας.
    ['Muscle ups 3x3', `Muscle-up: ${thrice('×3')}`],
    ['One arm chin up 3x1', `One-Arm Chin-up: ${thrice('×1')}`],
    ['Archer pull ups 3x5', `Archer Pull-ups: ${thrice('×5')}`],
    ['Australian pull ups 3x12', `Inverted Rows: ${thrice('×12')}`],
    ['Inverted row 3x10', `Inverted Rows: ${thrice('×10')}`],
    ['Assisted pull ups 3x8', `+Assisted pull ups: ${thrice('×8')}`],
    ['Band pull aparts 3x15', `+Band pull aparts: ${thrice('×15')}`],
    ['Diamond push ups 3x15', `Diamond Push-ups: ${thrice('×15')}`],
    ['Ring push ups 3x12', `Ring Push-ups: ${thrice('×12')}`],
    ['Typewriter pull ups 3x4', `+Typewriter pull ups: ${thrice('×4')}`],
    ['Decline push ups 3x15', `+Decline push ups: ${thrice('×15')}`],
    ['Hack squats 80kg 3x10', `Hack Squat: ${thrice('80×10')}`],
    ['Goblet squat 20kg 3x12', `Goblet Squat: ${thrice('20×12')}`],
    ['Split squat 20kg 3x10', `+Split squat: ${thrice('20×10')}`],
    ['T-bar rows 40kg 3x8', `T-Bar Row: ${thrice('40×8')}`],
    ['Cable row 50kg 3x10', `Seated Cable Row: ${thrice('50×10')}`],
    ['Bent over row 60kg 3x10', `Barbell Row: ${thrice('60×10')}`],
    ['Rows 60kg 3x10', `Barbell Row: ${thrice('60×10')}`],
    ['One arm dumbbell rows 30kg 3x10', `One-Arm Dumbbell Row: ${thrice('30×10')}`],
    ['Dumbbell row 30kg 3x10', `One-Arm Dumbbell Row: ${thrice('30×10')}`],
    ['Lat pulldown 60kg 3x10', `Lat Pulldown: ${thrice('60×10')}`],
    ['Hammer curls 14kg 3x10', `Hammer Curl: ${thrice('14×10')}`],
    ['Preacher curl 20kg 3x10', `Preacher Curl: ${thrice('20×10')}`],
    ['Dumbbell curls 12kg 3x12', `Biceps Curls: ${thrice('12×12')}`],
    ['Curls 12kg 3x12', `Biceps Curls: ${thrice('12×12')}`],
    ['Leg extension 40kg 3x12', `Leg Extension: ${thrice('40×12')}`],
    ['Leg curl 40kg 3x12', `Lying Leg Curl: ${thrice('40×12')}`],
    ['Lunges 20kg 3x10', `Lunges: ${thrice('20×10')}`],
    ['Walking lunges 20kg 3x10', `Lunges: ${thrice('20×10')}`],
    ['Tricep pushdown 25kg 3x12', `Triceps Pushdown (Cable): ${thrice('25×12')}`],
    ['Close grip bench press 60kg 3x8', `Close-Grip Bench Press: ${thrice('60×8')}`],
    ['Incline db press 24kg 3x10', `Incline Dumbbell Press: ${thrice('24×10')}`],
    ['Sumo deadlift 100kg 3x5', `+Sumo deadlift: ${thrice('100×5')}`],
    ['Shoulder tap 3x20', `+Shoulder tap: ${thrice('×20')}`],
    ['Leg press 100kg 3x10', `Leg Press: ${thrice('100×10')}`],
    ['Calf raises 60kg 3x15', `Calf Raise: ${thrice('60×15')}`],
    ['Shrugs 60kg 3x12', `Shrugs: ${thrice('60×12')}`],
    // Ελληνικά
    ['Έλξεις 3x8', `Pull-ups: ${thrice('×8')}`],
    ['Έλξεις με βάρος 20kg 3x5', `Weighted Pull-ups: ${thrice('20×5')}`],
    ['Κάμψεις 3x15', `Push-ups: ${thrice('×15')}`],
    ['Βυθίσεις 3x10', `Dips: ${thrice('×10')}`],
    ['Καθίσματα 80kg 3x5', `Back Squat: ${thrice('80×5')}`],
    ['Πάγκος 60kg 3x8', `Bench Press: ${thrice('60×8')}`],
    ['Πιέσεις πάγκου 60kg 3x8', `Bench Press: ${thrice('60×8')}`],
    ['Προβολές 20kg 3x10', `Lunges: ${thrice('20×10')}`],
    ['Σανίδα 3x60 δευτ', `Plank: ${thrice('60s')}`],
    ['Κατακόρυφος 3x30s', `Handstand: ${thrice('30s')}`],
    ['Εκτάσεις τρικεφάλων 25kg 3x12', `Triceps Extension: ${thrice('25×12')}`],
  ])('%s', (note, expected) => {
    expect(read(note)).toEqual([expected]);
  });
});

describe('notes: how sets are written', () => {
  it.each([
    // Βάρος και επαναλήψεις
    ['Bench press 3x8 80kg', thrice('80×8')],
    ['Bench press 3 x 8 80 kg', thrice('80×8')],
    ['Bench press 3x8 @ 80kg', thrice('80×8')],
    ['Bench press 3x8 (80kg)', thrice('80×8')],
    ['Bench press (80kg) 3x8', thrice('80×8')],
    ['Bench press 80kg: 8,8,8', thrice('80×8')],
    ['Bench press 3x8: 80kg', thrice('80×8')],
    ['Bench press 80kg x 8 x 3', thrice('80×8')],
    ['Bench press 80kg x8, x8, x8', thrice('80×8')],
    ['Bench press 80 x 8, 80 x 8', twice('80×8')],
    ['Bench press 80x8 80x8 75x10', '80×8 80×8 75×10'],
    ['Bench press 80x8, 80x8, 75x10', '80×8 80×8 75×10'],
    ['Bench press 80kgx8, 82.5kgx6', '80×8 82.5×6'],
    ['Bench press 8,8,8 @80kg', thrice('80×8')],
    ['Bench press 8/8/8 80kg', thrice('80×8')],
    ['Bench press - 80kg - 3x8', thrice('80×8')],
    ['Bench press 80kg 8-8-8', thrice('80×8')],
    ['Bench press 80 8 8 8', thrice('80×8')],
    ['3x8 bench press 80kg', thrice('80×8')],
    ['3x8 bench press @ 80kg', thrice('80×8')],
    ['1. Bench press 80kg 3x8', thrice('80×8')],
    ['A1) Bench press 80kg 3x8', thrice('80×8')],
    ['Bench press 80kg 3 sets of 8', thrice('80×8')],
    ['Bench press 80kg 3 sets x 8 reps', thrice('80×8')],
    ['Bench press 3 sets of 8 reps with 80kg', thrice('80×8')],
    // Ό,τι δεν είναι σετ, δεν γίνεται σετ.
    ['Bench press 80kg 3x8 rest 90s', thrice('80×8')],
    ['Bench press 80kg 3x8, rest: 2 min', thrice('80×8')],
    ['Bench press 80kg 3x8 (90s rest)', thrice('80×8')],
    ['Bench press 80kg 3x8 RPE 8', thrice('80×8')],
    ['Bench press 80kg 3x8 @8', thrice('80×8')],
    ['Bench press 80kg 3x8 @ RPE 8.5', thrice('80×8')],
    ['Bench press 80kg 3x8 (3s pause)', thrice('80×8')],
    ['Bench press 80kg 3x8 tempo 3-1-1', thrice('80×8')],
  ])('%s', (note, sets) => {
    expect(read(note)).toEqual([`Bench Press: ${sets}`]);
  });

  it.each([
    ['Pull ups 10 8 6', 'Pull-ups: ×10 ×8 ×6'],
    ['Pull ups 10, 8, 6', 'Pull-ups: ×10 ×8 ×6'],
    ['Pull ups 10-8-6', 'Pull-ups: ×10 ×8 ×6'],
    ['Pull ups 10 - 8 - 6', 'Pull-ups: ×10 ×8 ×6'],
    ['Pull ups 10/8/6', 'Pull-ups: ×10 ×8 ×6'],
    ['Pull ups 12', 'Pull-ups: ×12'],
    ['Pull ups x12', 'Pull-ups: ×12'],
    ['Pull ups 3xmax', `Pull-ups: ${thrice('×max')}`],
    ['3x10 pull ups', `Pull-ups: ${thrice('×10')}`],
    ['3 x 10 pull ups', `Pull-ups: ${thrice('×10')}`],
    ['20 push ups', 'Push-ups: ×20'],
    ['3 sets of 10 push ups', `Push-ups: ${thrice('×10')}`],
    ['Dips +20 3x5', `Dips: ${thrice('20×5')}`],
    ['Dips 3x5 +20kg', `Dips: ${thrice('20×5')}`],
    ['Dips bw+20kg 3x5', `Dips: ${thrice('20×5')}`],
    ['Weighted pull ups 3x5 20kg', `Weighted Pull-ups: ${thrice('20×5')}`],
    ['Plank 1min', 'Plank: 60s'],
    ['Plank 1:30, 1:00', 'Plank: 90s 60s'],
    ['Plank 2x1min', `Plank: ${twice('60s')}`],
    ["Plank 1'30''", 'Plank: 90s'],
    ['L-sit 20s, 15s, 10s', 'L-Sit: 20s 15s 10s'],
    ['L-sit 3 x 15 sec', `L-Sit: ${thrice('15s')}`],
    ['L-sit 15s x 3', `L-Sit: ${thrice('15s')}`],
    ['3x10s front lever', `Front Lever: ${thrice('10s')}`],
  ])('%s', (note, expected) => {
    expect(read(note)).toEqual([expected]);
  });
});

describe('notes: the exercise on its own line', () => {
  it('reads the sets written under a name', () => {
    expect(read('Bench press\n80x8\n80x8\n75x10\n\nPull ups\n10\n8\n6')).toEqual([
      'Bench Press: 80×8 80×8 75×10',
      'Pull-ups: ×10 ×8 ×6',
    ]);
  });

  it('reads numbered sets, as the other apps share them', () => {
    expect(
      read('Push day\n\nBench Press\nSet 1: 80 kg x 8\nSet 2: 82.5 kg x 6\n\nPlank\nSet 1: 1:00\nSet 2: 45s'),
    ).toEqual(['Bench Press: 80×8 82.5×6', 'Plank: 60s 45s']);
  });

  it('leaves out a remark that no sets follow', () => {
    expect(read('Felt strong today\nBench press 80kg 3x8\nShoulder a bit sore')).toEqual([
      `Bench Press: ${thrice('80×8')}`,
    ]);
  });
});

describe('notes: a drop set in brackets', () => {
  it.each([
    // Άλλη άσκηση, με όνομα: δική της γραμμή.
    ['Bicep curls: 26kg 5+3 (d.set Hamer curls 20kg 6)', ['Biceps Curls: 26×5 26×3', 'Hammer Curl: 20×6']],
    ['Bench press 100kg 5 (superset pull ups 3x8)', ['Bench Press: 100×5', `Pull-ups: ${thrice('×8')}`]],
    ['Bench press 100kg 5 (ss with svend press: 10kg 12)', ['Bench Press: 100×5', '+svend press: 10×12']],
    ['Bicep curls 30kg 5 (d set planche raise: 20kg 4)', ['Biceps Curls: 30×5', '+planche raise: 20×4']],
    // Χωρίς όνομα, ή με το ίδιο όνομα: μένει στην άσκηση της γραμμής.
    ['Lateral raises: 30kg 2 (d.set 24kg 4 + 16kg 7)', ['Lateral Raise: 30×2 24×4 16×7']],
    ['Back extension: 80kg 2+2 + 40kg (d.set 6) + 5', ['Back Extension: 80×2 80×2 40×6 40×5']],
    ['Bench press 100kg 5 (d.set close grip 60kg 8)', ['Bench Press: 100×5 60×8']],
  ])('%s', (note, expected) => {
    expect(read(note)).toEqual(expected);
  });
});

describe('notes: dates', () => {
  const sessions = (note: string, today = '2026-12-23') =>
    parseWorkoutNoteSessions(note, SEED_EXERCISES, 'kg', {}, undefined, today).map((session) => ({
      date: session.date,
      title: session.dateHeader?.title ?? null,
      names: session.lines.map((line) => line.suggestedName),
    }));

  it.each([
    ['23/12/2026', '2026-12-23', null],
    ['2026-12-23', '2026-12-23', null],
    ['Wed 23/12/2026', '2026-12-23', null],
    ['Τετάρτη 23-12-2026', '2026-12-23', null],
    ['23/12 Push day', '2026-12-23', 'Push day'],
    ['23/12/2026 - Legs & Core', '2026-12-23', 'Legs & Core'],
    ['Monday, 5 October 2026 at 18:03', '2026-10-05', null],
    ['Oct 5, 2026', '2026-10-05', null],
    ['5 Οκτωβρίου 2026', '2026-10-05', null],
  ])('%s', (header, date, title) => {
    expect(sessions(`${header}\nBench press 80kg 3x8`)).toEqual([
      { date, title, names: ['Bench Press'] },
    ]);
  });

  it('means the last time that day came around when no year is written', () => {
    expect(sessions('28/12\nBench press 80kg 3x8', '2027-01-05')[0]!.date).toBe('2026-12-28');
    expect(sessions('5/1\nBench press 80kg 3x8', '2027-01-05')[0]!.date).toBe('2027-01-05');
  });

  it('starts a new workout at a date that got glued to the line before it', () => {
    expect(
      sessions('Τετάρτη 9-12-2026\nBench press 80kg 3x8 Τρίτη 15-12-2026\nPull ups 3x8'),
    ).toEqual([
      { date: '2026-12-09', title: null, names: ['Bench Press'] },
      { date: '2026-12-15', title: null, names: ['Pull-ups'] },
    ]);
  });

  it.each([
    'Bench press 80kg 3x8 (27-11-2026)',
    'Bench press 80kg 3x8 since 2026-11-27',
    '10/8 pull ups 5x5',
    'The current local time is: 2026-12-09T14:02:03+02:00.',
  ])('does not take the date for sets or for a heading: %s', (note) => {
    const today = '2026-12-23';
    for (const session of parseWorkoutNoteSessions(note, SEED_EXERCISES, 'kg', {}, undefined, today)) {
      expect(session.date).toBe(today);
      for (const line of session.lines) {
        expect(line.sets.every((set) => (set.reps ?? 0) <= 10)).toBe(true);
      }
    }
  });
});
