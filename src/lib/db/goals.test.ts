import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './schema';
import { setCurrentUserId } from './session';
import {
  createGoal,
  getGoalProgress,
  getAllGoalProgress,
  goalWindow,
  listGoals,
  deleteGoal,
  setGoalArchived,
  reorderGoals,
} from './goals';
import { addSet, endWorkout, softDeleteSet, softDeleteWorkout, startWorkout } from './queries';
import { SEED_EXERCISES } from './seeds';
import { createTracker, addTrackerEntry } from './trackers';

/**
 * Ο υπολογιστής προόδου είναι ΕΝΑΣ για κάθε συνδυασμό μέτρου/περιόδου/εύρους,
 * οπότε τα tests καλύπτουν έναν εκπρόσωπο ανά κλάδο του υπολογισμού:
 * workout-level (sessions/distance/duration) και set-level (sets/reps/volume),
 * συν τα φίλτρα εύρους (άθλημα, άσκηση) και τους αποκλεισμούς (warm-up,
 * μη-ολοκληρωμένες προπονήσεις, εκτός παραθύρου).
 */

const squat = SEED_EXERCISES.find((e) => e.name === 'Back Squat')!;
const bench = SEED_EXERCISES.find((e) => e.name === 'Bench Press')!;

beforeEach(async () => {
  setCurrentUserId('goals-test-profile');
  await db.exercises.bulkPut(SEED_EXERCISES);
  // Καθαρή αφετηρία: αυτά τα tests μετρούν αθροίσματα, οπότε υπολείμματα
  // από προηγούμενο test θα άλλαζαν κάθε νούμερο.
  await db.goals.clear();
  await db.workouts.clear();
  await db.sets.clear();
});

async function loggedWorkout(
  kind: string,
  sets: { exercise_id: string; weight: number; reps: number; warmup?: boolean }[],
) {
  const w = await startWorkout(kind);
  for (const s of sets) {
    await addSet({
      workout_id: w.id,
      exercise_id: s.exercise_id,
      weight_kg: s.weight,
      bodyweight_kg: null,
      reps: s.reps,
      hold_seconds: null,
      ...(s.warmup ? { set_type: 'warmup' as const, is_warmup: true } : {}),
    });
  }
  await endWorkout(w.id);
  return w;
}

describe('goals — μέτρηση προόδου', () => {
  it('sessions: μετρά ΜΟΝΟ ολοκληρωμένες προπονήσεις', async () => {
    await loggedWorkout('strength', [{ exercise_id: squat.id, weight: 100, reps: 5 }]);
    await startWorkout('strength'); // σε εξέλιξη — δεν πρέπει να μετρήσει

    const goal = await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    const p = await getGoalProgress(goal);

    expect(p.current).toBe(1);
    expect(p.target).toBe(4);
    expect(p.ratio).toBeCloseTo(0.25);
  });

  it('volume_kg: αγνοεί τα warm-up σετ', async () => {
    await loggedWorkout('strength', [
      { exercise_id: squat.id, weight: 60, reps: 10, warmup: true }, // 600 — έξω
      { exercise_id: squat.id, weight: 100, reps: 5 }, // 500
      { exercise_id: squat.id, weight: 100, reps: 3 }, // 300
    ]);

    const goal = await createGoal({ metric: 'volume_kg', target: 1000, period: 'week' });
    expect((await getGoalProgress(goal)).current).toBe(800);
  });

  it('περιορίζεται σε μία άσκηση όταν δοθεί exercise_id', async () => {
    await loggedWorkout('strength', [
      { exercise_id: squat.id, weight: 100, reps: 5 },
      { exercise_id: bench.id, weight: 80, reps: 5 },
    ]);

    const goal = await createGoal({
      metric: 'sets',
      target: 10,
      period: 'week',
      exercise_id: squat.id,
    });
    expect((await getGoalProgress(goal)).current).toBe(1);
  });

  it('περιορίζεται σε ένα άθλημα όταν δοθεί activity_key', async () => {
    await loggedWorkout('strength', [{ exercise_id: squat.id, weight: 100, reps: 5 }]);
    await loggedWorkout('run', []);

    const runGoal = await createGoal({
      metric: 'sessions',
      target: 3,
      period: 'week',
      activity_key: 'run',
    });
    expect((await getGoalProgress(runGoal)).current).toBe(1);

    const allGoal = await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    expect((await getGoalProgress(allGoal)).current).toBe(2);
  });

  it('αγνοεί προπονήσεις εκτός του παραθύρου της περιόδου', async () => {
    const old = await startWorkout('strength', '2024-01-01');
    await endWorkout(old.id);

    const goal = await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    expect((await getGoalProgress(goal)).current).toBe(0);
  });

  it('reps: αθροίζει επαναλήψεις όλων των ασκήσεων', async () => {
    await loggedWorkout('strength', [
      { exercise_id: squat.id, weight: 100, reps: 5 },
      { exercise_id: bench.id, weight: 80, reps: 8 },
    ]);

    const goal = await createGoal({ metric: 'reps', target: 50, period: 'month' });
    expect((await getGoalProgress(goal)).current).toBe(13);
  });

  it('ratio κόβεται στο 1 αλλά το current κρατά την αλήθεια', async () => {
    await loggedWorkout('strength', [{ exercise_id: squat.id, weight: 100, reps: 5 }]);
    await loggedWorkout('strength', [{ exercise_id: squat.id, weight: 100, reps: 5 }]);

    const goal = await createGoal({ metric: 'sessions', target: 1, period: 'week' });
    const p = await getGoalProgress(goal);
    expect(p.ratio).toBe(1);
    expect(p.current).toBe(2);
  });

  it('createGoal απορρίπτει target <= 0', async () => {
    await expect(
      createGoal({ metric: 'sessions', target: 0, period: 'week' })
    ).rejects.toThrow('Goal target must be a finite number > 0');

    await expect(
      createGoal({ metric: 'sessions', target: -5, period: 'week' })
    ).rejects.toThrow('Goal target must be a finite number > 0');
  });
});

describe('goals — CRUD', () => {
  it('soft delete: ο στόχος φεύγει από τη λίστα αλλά μένει η εγγραφή', async () => {
    const g = await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    await deleteGoal(g.id);

    expect(await listGoals(true)).toHaveLength(0);
    expect(await db.goals.get(g.id)).toBeTruthy();
  });

  it('η αναδιάταξη γράφει display_order κατά σειρά', async () => {
    const a = await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    const b = await createGoal({ metric: 'volume_kg', target: 5000, period: 'week' });

    await reorderGoals([b.id, a.id]);
    expect((await listGoals()).map((g) => g.id)).toEqual([b.id, a.id]);
  });

  it('αρχειοθέτηση: φεύγει από την ενεργή λίστα, μένει με includeArchived', async () => {
    const g = await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    await setGoalArchived(g.id, true);

    expect(await listGoals()).toHaveLength(0);
    const withArchived = await listGoals(true);
    expect(withArchived).toHaveLength(1);
    expect(withArchived[0]!.is_archived).toBe(true);
    // Δεν είναι delete — η εγγραφή μένει ζωντανή (deleted_at null).
    expect((await db.goals.get(g.id))?.deleted_at).toBeNull();
  });

  it('επαναφορά αρχειοθετημένου στόχου τον ξαναβάζει στη λίστα', async () => {
    const g = await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    await setGoalArchived(g.id, true);
    await setGoalArchived(g.id, false);
    expect((await listGoals()).map((x) => x.id)).toEqual([g.id]);
  });

  it('getAllGoalProgress εξαιρεί τα αρχειοθετημένα by default, τα δείχνει με includeArchived', async () => {
    const active = await createGoal({ metric: 'sessions', target: 3, period: 'week' });
    const archived = await createGoal({ metric: 'reps', target: 100, period: 'week' });
    await setGoalArchived(archived.id, true);

    const defaults = await getAllGoalProgress();
    expect(defaults.map((p) => p.goal.id)).toEqual([active.id]);

    const all = await getAllGoalProgress(new Date(), true);
    expect(all).toHaveLength(2);
  });
});

/**
 * Το παράθυρο είναι το σημείο όπου «τι μετράμε» γίνεται «από πότε ως πότε».
 * Λάθος εδώ δεν σκάει — απλώς δίνει σιωπηλά λάθος νούμερα, γι' αυτό οι
 * ημερομηνίες είναι καρφωμένες αντί για «σήμερα».
 */
describe('goalWindow', () => {
  // Τετάρτη 12 Αυγούστου 2026, 15:30 τοπική ώρα.
  const wed = new Date(2026, 7, 12, 15, 30);

  it('ημερολογιακή εβδομάδα: ξεκινά Δευτέρα, κλείνει την επόμενη Δευτέρα', () => {
    const w = goalWindow('week', 'calendar', wed);
    expect(w.start.getDay()).toBe(1); // Δευτέρα
    expect(w.start.getDate()).toBe(10);
    expect(w.start.getHours()).toBe(0);
    expect(w.end.getDate()).toBe(17);
  });

  it('ημερολογιακή εβδομάδα: την Κυριακή μένει 1 μέρα, όχι 0', () => {
    const sun = new Date(2026, 7, 16, 9, 0);
    const w = goalWindow('week', 'calendar', sun);
    expect(w.start.getDate()).toBe(10); // ίδια εβδομάδα, όχι η επόμενη
    expect(w.daysLeft).toBe(1);
  });

  it('ημερολογιακή εβδομάδα: τη Δευτέρα το παράθυρο μόλις άνοιξε', () => {
    const mon = new Date(2026, 7, 10, 6, 0);
    const w = goalWindow('week', 'calendar', mon);
    expect(w.start.getDate()).toBe(10);
    expect(w.daysLeft).toBe(7);
  });

  it('ημερολογιακός μήνας: 1η ως 1η του επόμενου', () => {
    const w = goalWindow('month', 'calendar', wed);
    expect(w.start.getDate()).toBe(1);
    expect(w.start.getMonth()).toBe(7); // Αύγουστος
    expect(w.end.getMonth()).toBe(8); // Σεπτέμβριος
    expect(w.daysLeft).toBe(20); // 12 → 1 Σεπ
  });

  it('κυλιόμενη εβδομάδα: 7 μέρες πίσω από σήμερα, χωρίς προθεσμία', () => {
    const w = goalWindow('week', 'rolling', wed);
    expect(w.start.getDate()).toBe(6); // 12 - 6
    expect(w.daysLeft).toBeNull();
  });

  it('κυλιόμενο και ημερολογιακό ΔΕΝ ταυτίζονται μέσα στην εβδομάδα', () => {
    const cal = goalWindow('week', 'calendar', wed);
    const roll = goalWindow('week', 'rolling', wed);
    expect(cal.start.getTime()).not.toBe(roll.start.getTime());
  });

  it('η ημέρα ξεκινά τα μεσάνυχτα και στις δύο περιπτώσεις', () => {
    for (const anchor of ['calendar', 'rolling'] as const) {
      const w = goalWindow('day', anchor, wed);
      expect(w.start.getDate()).toBe(12);
      expect(w.start.getHours()).toBe(0);
    }
  });
});

describe('goals — περίοδος στόχου', () => {
  it('νέος στόχος είναι ημερολογιακός by default', async () => {
    const g = await createGoal({ metric: 'sessions', target: 4, period: 'week' });
    expect(g.period_anchor).toBe('calendar');
  });

  it('ημερολογιακή εβδομάδα αγνοεί προπόνηση της περασμένης εβδομάδας', async () => {
    // Τετάρτη 12/8· η προπόνηση έγινε Κυριακή 9/8 — προηγούμενη εβδομάδα.
    const w = await startWorkout('strength', '2026-08-09');
    await endWorkout(w.id);

    const wed = new Date(2026, 7, 12, 12, 0);
    const cal = await createGoal({
      metric: 'sessions',
      target: 4,
      period: 'week',
      period_anchor: 'calendar',
    });
    const roll = await createGoal({
      metric: 'sessions',
      target: 4,
      period: 'week',
      period_anchor: 'rolling',
    });

    // Το ίδιο δεδομένο, δύο έγκυρες αναγνώσεις: εκτός «αυτής της εβδομάδας»,
    // αλλά μέσα στις «τελευταίες 7 μέρες».
    expect((await getGoalProgress(cal, wed)).current).toBe(0);
    expect((await getGoalProgress(roll, wed)).current).toBe(1);
  });
});

describe('sessions στοχευμένες σε άσκηση', () => {
  it('μετρά μόνο προπονήσεις που περιείχαν την άσκηση, όχι όλες', async () => {
    await loggedWorkout('strength', [{ exercise_id: bench.id, weight: 60, reps: 5 }]);
    await loggedWorkout('strength', [{ exercise_id: squat.id, weight: 100, reps: 5 }]);
    await loggedWorkout('strength', [
      { exercise_id: bench.id, weight: 62, reps: 5 },
      { exercise_id: squat.id, weight: 100, reps: 5 },
    ]);

    const allSessions = await createGoal({ metric: 'sessions', target: 5, period: 'week' });
    expect((await getGoalProgress(allSessions)).current).toBe(3);

    const benchSessions = await createGoal({
      metric: 'sessions',
      target: 2,
      period: 'week',
      exercise_id: bench.id,
    });
    // 2 από τις 3 προπονήσεις είχαν bench
    expect((await getGoalProgress(benchSessions)).current).toBe(2);
  });

  it('warm-up-only άσκηση δεν μετρά τη session', async () => {
    await loggedWorkout('strength', [
      { exercise_id: bench.id, weight: 40, reps: 10, warmup: true },
      { exercise_id: squat.id, weight: 100, reps: 5 },
    ]);
    const benchSessions = await createGoal({
      metric: 'sessions',
      target: 1,
      period: 'week',
      exercise_id: bench.id,
    });
    expect((await getGoalProgress(benchSessions)).current).toBe(0);
  });
});

describe('skill milestone goals (skill_steps)', () => {
  it('μετρά κατακτημένα σκαλιά ενός skill, χωρίς προθεσμία', async () => {
    const t = new Date().toISOString();
    const skillId = 'skill-goal-test';
    const stepIds = ['sg-s1', 'sg-s2', 'sg-s3'];
    await db.skill_steps.bulkPut(
      stepIds.map((id, i) => ({
        id, skill_id: skillId, step_number: i + 1, name: `Step ${i + 1}`, description: '',
        target_type: 'hold', target_value: 10, target_unit: 's',
        added_weight_kg: null, benchmark_video_url: null, prerequisites: [],
        created_at: t, updated_at: t,
      })),
    );
    // κατέκτησε 2 από τα 3 σκαλιά
    await db.user_skill_step_completions.bulkPut(
      ['sg-s1', 'sg-s2'].map((sid, i) => ({
        id: `c-${i}`, user_id: 'goals-test-profile', skill_step_id: sid,
        achieved_value: 10, added_weight_kg: null, achieved_at: t, workout_id: null,
        notes: null, created_at: t,
      })),
    );

    const goal = await createGoal({ metric: 'skill_steps', target: 3, period: 'week', skill_id: skillId });
    const p = await getGoalProgress(goal);
    expect(p.current).toBe(2);
    expect(p.target).toBe(3);
    expect(p.ratio).toBeCloseTo(2 / 3);
    expect(p.daysLeft).toBeNull(); // milestone → χωρίς προθεσμία
  });

  it('skill goal χωρίς skill_id → 0 (δεν σκάει)', async () => {
    const goal = await createGoal({ metric: 'skill_steps', target: 5, period: 'week' });
    expect((await getGoalProgress(goal)).current).toBe(0);
  });
});

describe('strength goals (sets × reps @ weight)', () => {
  it('μετρά qualifying sets στο all-time window και αγνοεί warm-ups/λιγότερες επαναλήψεις', async () => {
    await loggedWorkout('strength', [
      { exercise_id: bench.id, weight: 100, reps: 5 },
      { exercise_id: bench.id, weight: 100, reps: 4 },
      { exercise_id: bench.id, weight: 110, reps: 5 },
      { exercise_id: bench.id, weight: 120, reps: 5, warmup: true },
    ]);
    const goal = await createGoal({
      metric: 'strength',
      target: 2,
      period: 'all',
      exercise_id: bench.id,
      target_weight: 100,
      target_reps: 5,
      load_mode: 'total',
    });
    const p = await getGoalProgress(goal);
    expect(p.current).toBe(2);
    expect(p.target).toBe(2);
    expect(p.ratio).toBe(1);
    expect(p.daysLeft).toBeNull();
  });

  it('added load mode μετρά μόνο το πρόσθετο βάρος', async () => {
    const pullup = SEED_EXERCISES.find((e) => e.name === 'Pull-ups')!;
    const w = await startWorkout('strength');
    await addSet({ workout_id: w.id, exercise_id: pullup.id, weight_kg: 20, bodyweight_kg: 72, reps: 5, hold_seconds: null });
    await addSet({ workout_id: w.id, exercise_id: pullup.id, weight_kg: 40, bodyweight_kg: 72, reps: 5, hold_seconds: null });
    await endWorkout(w.id);
    const goal = await createGoal({
      metric: 'strength',
      target: 1,
      period: 'all',
      exercise_id: pullup.id,
      target_weight: 40,
      target_reps: 5,
      load_mode: 'added',
    });
    expect((await getGoalProgress(goal)).current).toBe(1);
  });
});

describe('weight-target goals (top_weight — «70kg weighted pull-up»)', () => {
  it('συνολικό φορτίο: το καλύτερο σώμα + πρόσθετο της άσκησης, όποτε κι αν έγινε', async () => {
    const w = await startWorkout('strength');
    // weighted pull-up: σωματικό 72 + πρόσθετο 20 = 92· και ένα ελαφρύτερο
    await addSet({ workout_id: w.id, exercise_id: bench.id, weight_kg: 20, bodyweight_kg: 72, reps: 3, hold_seconds: null });
    await addSet({ workout_id: w.id, exercise_id: bench.id, weight_kg: 10, bodyweight_kg: 72, reps: 5, hold_seconds: null });
    await endWorkout(w.id);

    const goal = await createGoal({ metric: 'top_weight', target: 90, period: 'week', exercise_id: bench.id, load_mode: 'total' });
    const p = await getGoalProgress(goal);
    expect(p.current).toBe(92); // 72+20, όχι μόνο 20
    expect(p.ratio).toBe(1); // 92 >= 90 → πιάστηκε
    expect(p.unit).toBe('kg');
    expect(p.daysLeft).toBeNull(); // milestone
  });

  it('αγνοεί warm-up και άλλες ασκήσεις', async () => {
    const w = await startWorkout('strength');
    await addSet({ workout_id: w.id, exercise_id: bench.id, weight_kg: 999, bodyweight_kg: 72, reps: 1, hold_seconds: null, set_type: 'warmup', is_warmup: true });
    await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 200, bodyweight_kg: null, reps: 1, hold_seconds: null });
    await endWorkout(w.id);
    const goal = await createGoal({ metric: 'top_weight', target: 100, period: 'week', exercise_id: bench.id });
    expect((await getGoalProgress(goal)).current).toBe(0); // μόνο warm-up bench → 0
  });
});

describe('custom goals (tracker + windowed entries)', () => {
  it('progress = άθροισμα entries στο παράθυρο· append-only +/−· windowed', async () => {
    const tr = await createTracker('Cold showers');
    const g = await createGoal({ metric: 'custom', target: 30, period: 'week', custom_tracker_id: tr.id });

    let p = await getGoalProgress(g);
    expect(p.current).toBe(0);
    expect(p.daysLeft).not.toBeNull(); // windowed (calendar week) → έχει προθεσμία

    await addTrackerEntry(tr.id, 5);
    await addTrackerEntry(tr.id, 3);
    await addTrackerEntry(tr.id, -1);
    p = await getGoalProgress(g);
    expect(p.current).toBe(7); // 5+3-1, entries μέσα στο τρέχον παράθυρο
    expect(p.ratio).toBeCloseTo(7 / 30);
  });

  it('ο ίδιος tracker μοιράζεται σε πολλούς στόχους (reusable)', async () => {
    const tr = await createTracker('Meditation');
    await addTrackerEntry(tr.id, 10);
    const weekly = await createGoal({ metric: 'custom', target: 20, period: 'week', custom_tracker_id: tr.id });
    const monthly = await createGoal({ metric: 'custom', target: 80, period: 'month', custom_tracker_id: tr.id });
    expect((await getGoalProgress(weekly)).current).toBe(10);
    expect((await getGoalProgress(monthly)).current).toBe(10);
  });
});

describe('reps goal — rest-pause mini-reps (audit #12)', () => {
  it('τα rest_pause_reps μετράνε στο σύνολο επαναλήψεων, ίδιος ορισμός με τον όγκο', async () => {
    const w = await startWorkout('strength');
    // Σετ rest-pause 5 κύριες + 3+2 mini = 10 συνολικές επαναλήψεις.
    await addSet({
      workout_id: w.id,
      exercise_id: squat.id,
      weight_kg: 60,
      bodyweight_kg: null,
      reps: 5,
      hold_seconds: null,
      set_type: 'rest_pause',
      rest_pause_reps: [3, 2],
    });
    await endWorkout(w.id);

    const repsGoal = await createGoal({ metric: 'reps', target: 100, period: 'week' });
    expect((await getGoalProgress(repsGoal)).current).toBe(10); // ΟΧΙ 5

    // Ίδιος αριθμός reps χρησιμοποιείται και στον όγκο (60kg × 10 = 600).
    const volGoal = await createGoal({ metric: 'volume_kg', target: 1000, period: 'week' });
    expect((await getGoalProgress(volGoal)).current).toBe(600);
  });
});

describe('γενικοί κανόνες στόχων (audit checks)', () => {
  it('σβησμένη προπόνηση δεν μετράει (ούτε τα σετ της)', async () => {
    const w = await startWorkout('strength');
    await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 5, hold_seconds: null });
    await endWorkout(w.id);
    await softDeleteWorkout(w.id);

    const g = await createGoal({ metric: 'reps', target: 50, period: 'week' });
    expect((await getGoalProgress(g)).current).toBe(0);
  });

  it('σβησμένο σετ δεν μετράει', async () => {
    const w = await startWorkout('strength');
    const s1 = await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 5, hold_seconds: null });
    await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 3, hold_seconds: null });
    await endWorkout(w.id);
    await softDeleteSet(s1.id);

    const g = await createGoal({ metric: 'reps', target: 50, period: 'week' });
    expect((await getGoalProgress(g)).current).toBe(3);
  });

  it('warm-up σετ δεν μετράνε σε reps/volume/sets', async () => {
    const w = await startWorkout('strength');
    await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 60, bodyweight_kg: null, reps: 10, hold_seconds: null, set_type: 'warmup', is_warmup: true });
    await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 5, hold_seconds: null });
    await endWorkout(w.id);

    expect((await getGoalProgress(await createGoal({ metric: 'reps', target: 50, period: 'week' }))).current).toBe(5);
    expect((await getGoalProgress(await createGoal({ metric: 'sets', target: 10, period: 'week' }))).current).toBe(1);
    expect((await getGoalProgress(await createGoal({ metric: 'volume_kg', target: 1000, period: 'week' }))).current).toBe(500);
  });

  it('η εβδομάδα ξεκινά Δευτέρα σε τοπική ώρα — προπόνηση Κυριακής ΔΕΝ μετρά στην επόμενη', async () => {
    // Δευτέρα 12/1/2026, 09:00 τοπική· η εβδομάδα άνοιξε τα μεσάνυχτα της Δευτέρας.
    const monday = new Date(2026, 0, 12, 9, 0);
    const w = await startWorkout('strength', '2026-01-11'); // Κυριακή (προηγούμενη εβδομάδα)
    await addSet({ workout_id: w.id, exercise_id: squat.id, weight_kg: 100, bodyweight_kg: null, reps: 5, hold_seconds: null });
    await endWorkout(w.id);

    const g = await createGoal({ metric: 'sessions', target: 4, period: 'week', period_anchor: 'calendar' });
    expect((await getGoalProgress(g, monday)).current).toBe(0);
  });
});
