import { describe, expect, it } from 'vitest';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import type { Exercise } from '@/lib/db/types';
import { parseDateHeader, parseWorkoutNoteSessions, parseWorkoutNotes } from './parseWorkoutNotes';

const customExercises: Exercise[] = [
  ...SEED_EXERCISES,
  {
    id: 'ex-custom-mu',
    user_id: 'u1',
    name: 'Muscle Up',
    category: 'pull',
    movement_type: 'compound',
    equipment: [],
    is_weighted: true,
    is_bodyweight: true,
    default_unit: 'reps',
    notes: null,
    is_archived: false,
    created_at: '',
    updated_at: '',
    deleted_at: null,
  },
  {
    id: 'ex-custom-planche',
    user_id: 'u1',
    name: 'Planche Raise',
    category: 'push',
    movement_type: 'isolation',
    equipment: ['dumbbells'],
    is_weighted: true,
    is_bodyweight: false,
    default_unit: 'kg',
    notes: null,
    is_archived: false,
    created_at: '',
    updated_at: '',
    deleted_at: null,
  },
  {
    id: 'ex-custom-fl-row',
    user_id: 'u1',
    name: 'Front Lever Row',
    category: 'pull',
    movement_type: 'compound',
    equipment: [],
    is_weighted: true,
    is_bodyweight: false,
    default_unit: 'kg',
    notes: null,
    is_archived: false,
    created_at: '',
    updated_at: '',
    deleted_at: null,
  },
];

describe('parseWorkoutNotes — real-world workout notes paste', () => {
  it('parses an entire mixed Greek/English calisthenics + weights note with drop sets, half reps, and 4xmax', () => {
    const raw = `(.    Bw Mu :2+1+1+1
W.pull ups:30kg 5+4+3(drop set 10kg 7)
Biceps:26kg 2,5+1(drop set 18kg 10)16kg 10
Με βαράκια όρθιο ίσχυα χέρια για Blanche -reps;16kg 6
Bench :80kg 1 + 90kg 1 + 100kg 1 + 80kg 6
Tricep standing tall arms ;60kg 9+ 70kg 8(50kg 9)
Rows machine για sat(καλησθενικη άσκηση ):18kg 4xmax)`;

    const parsed = parseWorkoutNotes(raw, customExercises, 'kg');
    expect(parsed).toHaveLength(7);

    // 1. Bw Mu -> Muscle Up (4 BW sets)
    expect(parsed[0]!.matchedExerciseId).toBe('ex-custom-mu');
    expect(parsed[0]!.sets).toEqual([
      { weightKg: null, reps: 2 },
      { weightKg: null, reps: 1 },
      { weightKg: null, reps: 1 },
      { weightKg: null, reps: 1 },
    ]);

    // 2. W.pull ups -> Weighted Pull-ups (30kg 5,4,3 + drop 10kg 7)
    expect(parsed[1]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000010');
    expect(parsed[1]!.sets).toHaveLength(4);
    expect(parsed[1]!.sets[3]).toMatchObject({ weightKg: 10, reps: 7, setType: 'dropset' });

    // 3. Biceps -> Biceps Curls (26kg 2.5, 1 + drop 18kg 10 + 16kg 10)
    expect(parsed[2]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000006');
    expect(parsed[2]!.sets[0]).toEqual({ weightKg: 26, reps: 2.5 });
    expect(parsed[2]!.sets[2]).toMatchObject({ weightKg: 18, reps: 10, setType: 'dropset' });
    expect(parsed[2]!.sets[3]).toEqual({ weightKg: 16, reps: 10 });

    // 4. Blanche -> Planche Raise (16kg x 6)
    expect(parsed[3]!.matchedExerciseId).toBe('ex-custom-planche');
    expect(parsed[3]!.sets).toEqual([{ weightKg: 16, reps: 6 }]);

    // 5. Bench -> Bench Press (80x1, 90x1, 100x1, 80x6)
    expect(parsed[4]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000001');
    expect(parsed[4]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([
      [80, 1],
      [90, 1],
      [100, 1],
      [80, 6],
    ]);

    // 6. Tricep standing tall arms -> Triceps Extension
    expect(parsed[5]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000022');
    expect(parsed[5]!.sets[2]).toMatchObject({ weightKg: 50, reps: 9, setType: 'dropset' });

    // 7. Rows machine για sat -> Front Lever Row (18kg 4xmax)
    expect(parsed[6]!.matchedExerciseId).toBe('ex-custom-fl-row');
    expect(parsed[6]!.sets).toHaveLength(4);
    expect(parsed[6]!.sets.every((s) => s.weightKg === 18 && s.reps === null && s.setType === 'amrap')).toBe(true);
  });

  it('flags suspicious numbers like a typo 1100kg for user review instead of silently guessing', () => {
    const parsed = parseWorkoutNotes('Bench : 80kg 1 + 90kg 1100kg 1', customExercises, 'kg');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.hasSuspectValues).toBe(true);
  });

  it('returns matchedExerciseId=null with cleaned suggestedName for unknown exercises', () => {
    const parsed = parseWorkoutNotes('Zanetti Fly: 14kg 8+8', customExercises, 'kg');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.matchedExerciseId).toBeNull();
    expect(parsed[0]!.suggestedName).toBe('Zanetti Fly');
    expect(parsed[0]!.sets).toEqual([
      { weightKg: 14, reps: 8 },
      { weightKg: 14, reps: 8 },
    ]);
  });

  it('ignores blank lines and non-set commentary lines', () => {
    const parsed = parseWorkoutNotes('\nFelt great today!\n\nBench: 100kg 5\n', customExercises, 'kg');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000001');
  });

  it('parses date headers with year-typo and weekday-mismatch detection', () => {
    const ok = parseDateHeader('Παρασκευή 27-11-2026', '2026-12-09');
    expect(ok).toEqual({ rawHeader: 'Παρασκευή 27-11-2026', date: '2026-11-27', title: null, warnings: [] });

    const typo = parseDateHeader('Τρίτη  02-12-2926', '2026-12-09');
    expect(typo?.date).toBe('2026-12-02');
    expect(typo?.warnings).toEqual([
      { kind: 'year_typo', rawYear: 2926, fixedYear: 2026 },
      { kind: 'weekday_mismatch', nearest: '2026-12-01' },
    ]);
  });

  it.each([
    // «Τρίτη 2/12» ήταν Τετάρτη· η κοντινότερη Τρίτη είναι την προηγουμένη.
    ['Τρίτη 02-12-2026', '2026-12-02', [{ kind: 'weekday_mismatch', nearest: '2026-12-01' }]],
    ['Πέμπτη 02-12-2026', '2026-12-02', [{ kind: 'weekday_mismatch', nearest: '2026-12-03' }]],
    ['Κυριακή 02-12-2026', '2026-12-02', [{ kind: 'weekday_mismatch', nearest: '2026-11-29' }]],
    ['Tuesday 1 December 2026', '2026-12-01', []],
    // Η κοντινότερη Πέμπτη είναι αύριο: δεν προτείνεται.
    ['Πέμπτη 09-12-2026', '2026-12-09', [{ kind: 'weekday_mismatch', nearest: null }]],
    // Προπόνηση στο μέλλον δεν υπάρχει.
    ['Τρίτη 29-12-2026', '2026-12-09', [{ kind: 'future' }]],
    ['5/1/2027', '2026-12-09', [{ kind: 'future' }]],
    ['31-12-2926', '2025-12-31', [{ kind: 'year_typo', rawYear: 2926, fixedYear: 2025 }]],
  ])('%s', (header, date, warnings) => {
    expect(parseDateHeader(header, '2026-12-09')).toMatchObject({ date, warnings });
  });

  it('keeps the id of a line while its text stays the same, wherever it moves', () => {
    const ids = (note: string) => parseWorkoutNotes(note, customExercises, 'kg').map((line) => line.id);
    const [bench, again] = ids('Bench: 100kg 5\nBench: 100kg 5');
    expect(again).not.toBe(bench);
    expect(ids('Pull ups: 40kg 3\nBench: 100kg 5')[1]).toBe(bench);
    expect(ids('Bench: 100kg 6')[0]).not.toBe(bench);
  });

  it('splits multi-workout notes by date headers and handles all real-world Greek/English shorthand', () => {
    const fullLib: Exercise[] = [
      ...customExercises,
      { ...customExercises[customExercises.length - 1]!, id: 'ex-shoulder', name: 'Shoulder Press', category: 'push' },
      { ...customExercises[customExercises.length - 1]!, id: 'ex-wpistol', name: 'Weighted Pistol Squat', category: 'legs' },
      { ...customExercises[customExercises.length - 1]!, id: 'ex-backext', name: 'Back Extension', category: 'legs' },
      { ...customExercises[customExercises.length - 1]!, id: 'ex-lsitraise', name: 'L-Sit Raise', category: 'core' },
    ];
    const raw = `Παρασκευή 27-11-2026
Bw muscle up:2,5+2+2+2
Pull ups:40kg 2+1+1+1(20kg d.set 7reps)
Bench press:80kg 2 + 100kg 1+ 90kg 3+3
Incline bench press:80kg 4,5+3+3
Bicep curls:30kg 1+ fail + 20kg 8+6+5 (d set  Με βαράκια όρθιο ίσχυα χέρια για planche -reps:20 kg 4 reps)
Lateral raises :30kg 2 fake half reps(d.set 24kg 4 + 16kg 7)
Tricep standing tall arms :90kg 1 aάλλη τεχνική (ακουμπάω χτεσινό να πιάνω grip με παλάμη ) 55kg 9+9

Τρίτη  02-12-2926
Bw muscle up: 4+2+2+1
Pull ups:40kg 3+2+1+1(20kg 3)
Bench press:60kg 3 + 80kg 2+ 100kg 1+0,5 95kg 1+ 0,5 + 85kg 2
Bicep curls:30kg 0,5 + 0,5 + 26kg 2+2 20kg 9+5
Me d.set  Lateral raises :30kg 3+3 fake + 26kg  3+3 20kg 6+4
Shoulder press dumbell στο bench :20kg it’s 8+ 8+ 6
Με βαράκια όρθιο ίσχυα χέρια για planche:16kg 8+6
D.set Με βαράκια όρθιο ίσχυα χέρια για Sat:16kg 8+6
Tricep standing tall arms :90kg 2+1

Πέμπτη 02-12-2026
Pistol squats me bw:12,5 dumbell 3+2+2
Weighted squats:90kg 2 + 115kg 2+2+1
Back extension:80kg 2+2+1 + 40kg (d.set 6) + 5
Leg raises : 9+5+5+3
Εκεί που ακουμπάς χέρια και πλάτη l sit raised + 10kg 8+8+6`;

    const sessions = parseWorkoutNoteSessions(raw, fullLib, 'kg', {}, undefined, '2026-12-09');
    expect(sessions).toHaveLength(3);
    expect(sessions[0]!.date).toBe('2026-11-27');
    expect(sessions[0]!.dateHeader?.warnings).toEqual([]);
    // 7 lines + 1 split embedded Planche Raise drop set = 8 lines
    expect(sessions[0]!.lines).toHaveLength(8);
    expect(sessions[0]!.lines[1]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000010'); // Weighted Pull-ups
    expect(sessions[0]!.lines[1]!.sets).toHaveLength(5);
    expect(sessions[0]!.lines[4]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000006'); // Biceps Curls
    expect(sessions[0]!.lines[4]!.sets[1]).toMatchObject({ weightKg: 30, reps: null, setType: 'failure' });
    expect(sessions[0]!.lines[5]!.matchedExerciseId).toBe('ex-custom-planche'); // split embedded Planche Raise
    expect(sessions[0]!.lines[5]!.sets).toEqual([{ weightKg: 20, reps: 4, setType: 'dropset' }]);

    // Session 2: Shoulder press στο bench matches Shoulder Press (NOT Bench Press!), Me d.set marks lower weights dropset
    expect(sessions[1]!.dateHeader?.warnings.some((w) => w.kind === 'year_typo')).toBe(true);
    const shoulder = sessions[1]!.lines.find((l) => l.rawName.includes('Shoulder press'))!;
    expect(shoulder.matchedExerciseId).toBe('ex-shoulder');
    expect(shoulder.sets.map((s) => [s.weightKg, s.reps])).toEqual([[20, 8], [20, 8], [20, 6]]);
    const lat2 = sessions[1]!.lines.find((l) => l.matchedExerciseId === 'ex-00000000-0000-4000-8000-000000000021')!;
    expect(lat2.sets).toHaveLength(6);
    expect(lat2.sets.slice(2).every((s) => s.setType === 'dropset')).toBe(true);

    // Session 3: Pistol squats -> Weighted Pistol Squat 12.5kg, Back extension -> 5 sets, L-Sit Raise -> 10kg 8+8+6
    expect(sessions[2]!.lines).toHaveLength(5);
    expect(sessions[2]!.lines[0]!.matchedExerciseId).toBe('ex-wpistol');
    expect(sessions[2]!.lines[0]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([[12.5, 3], [12.5, 2], [12.5, 2]]);
    expect(sessions[2]!.lines[1]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000007');
    expect(sessions[2]!.lines[2]!.matchedExerciseId).toBe('ex-backext');
    expect(sessions[2]!.lines[2]!.sets).toHaveLength(5);
    expect(sessions[2]!.lines[3]!.matchedExerciseId).toBe('ex-00000000-0000-4000-8000-000000000027');
    expect(sessions[2]!.lines[4]!.matchedExerciseId).toBe('ex-lsitraise');
    expect(sessions[2]!.lines[4]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([[10, 8], [10, 8], [10, 6]]);
  });
});

describe('«Upper» με drop sets, γύρους και max', () => {
  const [day] = parseWorkoutNoteSessions(
    `Τρίτη 22-12-2026
Bw muscle up: 4+2+2+2+2+1
Pull ups:45kg 2+1+1+ 30kg 4+2
Bench press: 85kg 2 + 100kg 1+1+1+1 (85kg 4)
Bicep curls:30kg 2+1+1(d.set 22kg 8kg )+ 6
Me d.set Tricep one arm πάνω από κεφάλι με βαράκια :15kg 2+2+2 + 10kg 8+6
Me d.set  βαράκια όρθιο ίσχυα χέρια για Sat: 25kg 3+3+2 + 18kg 4
Me d.set Tricep two arms πάνω από κεφάλι με βαράκι  :22kg 10+6
Shadow boxing (jabs + crose + upper cuts ):  rounds max reps its cycle me 8kg + 1 round with no dumbbells
Μόνο πήχη Sam Sulek exercise cable :45kg 5xmax sets
Πήχη πάνω και κάτω σε cable 4xmax reps me 20kg 4rounds`,
    customExercises,
    'kg',
    {},
    undefined,
    '2026-12-24',
  );
  const written = (line: number) =>
    day!.lines[line]!.sets
      .map((s) => `${s.weightKg ?? 'bw'}x${s.reps ?? 'max'}${s.setType === 'dropset' ? '↓' : ''}`)
      .join(' ');

  it.each([
    [0, 'bwx4 bwx2 bwx2 bwx2 bwx2 bwx1'],
    [1, '45x2 45x1 45x1 30x4 30x2'],
    [2, '85x2 100x1 100x1 100x1 100x1 85x4↓'],
    // «22kg 8kg» = 22 κιλά για 8, και το «+ 6» μένει στα ίδια κιλά.
    [3, '30x2 30x1 30x1 22x8↓ 22x6'],
    [4, '15x2 15x2 15x2 10x8↓ 10x6↓'],
    [5, '25x3 25x3 25x2 18x4↓'],
    [6, '22x10↓ 22x6↓'],
    [7, '8xmax bwxmax'],
    [8, '45xmax 45xmax 45xmax 45xmax 45xmax'],
    [9, '20xmax 20xmax 20xmax 20xmax'],
  ])('γραμμή %i', (line, sets) => {
    expect(written(line)).toBe(sets);
  });

  it('οι γύροι και το «χωρίς βάρος» δεν μπερδεύουν τις συνηθισμένες γραφές', () => {
    const sets = (text: string) =>
      parseWorkoutNotes(text, customExercises)[0]!.sets.map((s) => [s.weightKg, s.reps]);
    expect(sets('Push ups: 3 rounds of 10')).toEqual([[null, 10], [null, 10], [null, 10]]);
    expect(sets('Pull ups: 20kg 5 + 8 χωρίς βάρος')).toEqual([[20, 5], [null, 8]]);
    expect(sets('Bench press: 80kg 5 + 60kg 8')).toEqual([[80, 5], [60, 8]]);
    expect(sets('Bench press: 80kg 60kg 8')).toEqual([[60, 8]]);
  });
});
