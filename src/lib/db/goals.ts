/**
 * Στόχοι στα μέτρα του χρήστη.
 *
 * Γιατί ξεχωριστό module: το `queries.ts` έχει ήδη ~80 συναρτήσεις. Οι στόχοι
 * είναι αυτοτελής μηχανή (ορισμός → μέτρηση → πρόοδος) και διαβάζεται πιο
 * εύκολα μαζεμένη. Ο κανόνας «components ΠΟΤΕ db.* απευθείας» ισχύει κανονικά.
 *
 * Η κεντρική ιδέα: ΕΝΑΣ υπολογιστής προόδου που δέχεται τους τέσσερις άξονες
 * του στόχου (μέτρο × ποσό × περίοδος × εύρος). Χωρίς αυτό θα χρειαζόταν νέα
 * συνάρτηση για κάθε συνδυασμό — «εβδομαδιαίος όγκος», «μηνιαία χιλιόμετρα»,
 * «σετ έλξεων/εβδομάδα» — και θα σταματούσαμε στους 3-4 που φανταστήκαμε εμείς.
 */

import { v4 as uuid } from 'uuid';
import { db } from './schema';
import { getCurrentUserId } from './session';
import { setReps, setVolume } from '../domain/volume';
import { bodyweightLookup } from './bodyweightLoad';
import { localDay } from './queries';
import type { Goal, GoalMetric, GoalPeriod, GoalPeriodAnchor, SetEntry } from './types';

const now = () => new Date().toISOString();

/** Πόσες μέρες πίσω κοιτά κάθε περίοδος όταν είναι κυλιόμενη. */
export const PERIOD_DAYS: Record<GoalPeriod, number> = {
  day: 1,
  week: 7,
  month: 30,
  all: 0,
};

export interface GoalWindow {
  /** Αρχή του παραθύρου (00:00 τοπική ώρα). */
  start: Date;
  /**
   * Τέλος του παραθύρου. Για κυλιόμενα είναι «τώρα» — δεν υπάρχει προθεσμία,
   * το παράθυρο σέρνεται. Για ημερολογιακά είναι η στιγμή που κλείνει.
   */
  end: Date;
  /** Μέρες που απομένουν ως το κλείσιμο· null όταν δεν υπάρχει προθεσμία. */
  daysLeft: number | null;
}

/**
 * Το παράθυρο μέτρησης ενός στόχου.
 *
 * Καθαρή συνάρτηση με ενέσιμο «τώρα», ώστε να ελέγχεται σε συγκεκριμένες
 * ημερομηνίες — αλλιώς τα tests για «η εβδομάδα ξεκινά Δευτέρα» θα άλλαζαν
 * αποτέλεσμα ανάλογα με τη μέρα που τρέχουν.
 *
 * Η εβδομάδα ξεκινά **Δευτέρα** (ευρωπαϊκή σύμβαση, ίδια με το ημερολόγιο
 * της εφαρμογής· δεν αναμιγνύουμε δύο ορισμούς «εβδομάδας» στο ίδιο app).
 */
export function goalWindow(
  period: GoalPeriod,
  anchor: GoalPeriodAnchor,
  now: Date = new Date(),
): GoalWindow {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  if (period === 'all') {
    return { start: new Date(0), end: now, daysLeft: null };
  }

  if (anchor === 'rolling') {
    start.setDate(start.getDate() - (PERIOD_DAYS[period] - 1));
    return { start, end: now, daysLeft: null };
  }

  const end = new Date(start);
  if (period === 'week') {
    // getDay(): 0=Κυριακή → μετατροπή σε 0=Δευτέρα
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    end.setTime(start.getTime());
    end.setDate(end.getDate() + 7);
  } else if (period === 'month') {
    start.setDate(1);
    end.setTime(start.getTime());
    end.setMonth(end.getMonth() + 1);
  } else {
    end.setDate(end.getDate() + 1);
  }

  // Το `end` είναι το πρώτο 00:00 ΕΚΤΟΣ παραθύρου· οι μέρες που απομένουν
  // μετρώνται από τα μεσάνυχτα του σήμερα, όχι από την τρέχουσα ώρα.
  const todayMidnight = new Date(now);
  todayMidnight.setHours(0, 0, 0, 0);
  const daysLeft = Math.round((end.getTime() - todayMidnight.getTime()) / 86_400_000);

  return { start, end, daysLeft };
}

/** Μονάδα εμφάνισης ανά μέτρο — ώστε το UI να μη «μαντεύει». */
export const METRIC_UNIT: Record<GoalMetric, string> = {
  sessions: '',
  volume_kg: 'kg',
  sets: '',
  reps: '',
  distance_km: 'km',
  duration_min: 'min',
  skill_steps: '',
  top_weight: 'kg',
  custom: '',
  strength: '',
};

/** Milestone metrics — μετρώνται όλη-την-ώρα (κατάκτηση), όχι σε παράθυρο χρόνου.
 *  Το `custom` ΔΕΝ είναι εδώ: αθροίζει tracker entries μέσα στο παράθυρο σαν
 *  κάθε άλλο windowed metric («meditate 20 min/εβδομάδα» κλείνει εβδομαδιαία). */
export const MILESTONE_METRICS: readonly GoalMetric[] = ['skill_steps', 'top_weight'];

/**
 * Πόσα σκαλιά ενός skill έχεις κατακτήσει και πόσα συνολικά. Ζει εδώ (κι όχι
 * στο queries.ts) γιατί το χρειάζεται μόνο η μηχανή στόχων — για την προτεινόμενη
 * τιμή ενός milestone goal («κατέκτησε το skill = όλα τα N σκαλιά»).
 */
export async function getSkillStepStats(
  skillId: string,
): Promise<{ cleared: number; total: number }> {
  const steps = (await db.skill_steps.where('skill_id').equals(skillId).toArray()).filter(
    (s) => s.deleted_at == null,
  );
  const stepIds = new Set(steps.map((s) => s.id));
  const completions = (
    await db.user_skill_step_completions.where('user_id').equals(getCurrentUserId()).toArray()
  ).filter((r) => r.deleted_at == null && stepIds.has(r.skill_step_id));
  return { cleared: completions.length, total: steps.length };
}

/* ─────────────────────────── CRUD ─────────────────────────── */

export async function listGoals(includeArchived = false): Promise<Goal[]> {
  const rows = await db.goals.where('user_id').equals(getCurrentUserId()).toArray();
  return rows
    .filter((g) => g.deleted_at == null && (includeArchived || !g.is_archived))
    .sort((a, b) => a.display_order - b.display_order);
}

export async function createGoal(
  input: Pick<Goal, 'metric' | 'target' | 'period'> &
    Partial<
      Pick<
        Goal,
        | 'label'
        | 'activity_key'
        | 'exercise_id'
        | 'skill_id'
        | 'custom_tracker_id'
        | 'period_anchor'
        | 'target_weight'
        | 'target_reps'
        | 'load_mode'
      >
    >,
): Promise<Goal> {
  // Validate target upfront
  if (!Number.isFinite(input.target) || input.target <= 0) {
    throw new Error(`Goal target must be a finite number > 0, got ${input.target}`);
  }

  const t = now();
  const existing = await listGoals(true);
  const goal: Goal = {
    id: uuid(),
    user_id: getCurrentUserId(),
    label: input.label?.trim() || null,
    metric: input.metric,
    target: input.target,
    period: input.period,
    // Ημερολογιακό by default: «αυτή την εβδομάδα» είναι ο τρόπος που
    // σκέφτεται ο περισσότερος κόσμος όταν λέει «4 φορές την εβδομάδα».
    period_anchor: input.period_anchor ?? 'calendar',
    activity_key: input.activity_key ?? null,
    exercise_id: input.exercise_id ?? null,
    skill_id: input.skill_id ?? null,
    custom_tracker_id: input.custom_tracker_id ?? null,
    target_weight: input.target_weight ?? null,
    target_reps: input.target_reps ?? null,
    load_mode: input.load_mode ?? null,
    manual_value: null,
    display_order: existing.length,
    is_archived: false,
    created_at: t,
    updated_at: t,
    deleted_at: null,
  };
  await db.goals.add(goal);
  return goal;
}

export async function updateGoal(
  id: string,
  patch: Partial<Omit<Goal, 'id' | 'user_id' | 'created_at'>>,
): Promise<void> {
  await db.goals.update(id, { ...patch, updated_at: now() });
}

/** Soft delete — ίδια σημασιολογία με τον υπόλοιπο κώδικα. */
export async function deleteGoal(id: string): Promise<void> {
  await db.goals.update(id, { deleted_at: now(), updated_at: now() });
}

/**
 * Αρχειοθέτηση = «απόσυρση» στόχου χωρίς να χαθεί. Ένας στόχος φεύγει από τη
 * λίστα αλλά μένει στη βάση, ώστε να μπορεί να επανέλθει (σε αντίθεση με το
 * soft-delete που τον κρύβει για πάντα). Η λίστα φιλτράρει τα αρχειοθετημένα.
 */
export async function setGoalArchived(id: string, archived: boolean): Promise<void> {
  await db.goals.update(id, { is_archived: archived, updated_at: now() });
}

export async function reorderGoals(idsInOrder: string[]): Promise<void> {
  const t = now();
  await db.transaction('rw', db.goals, async () => {
    await Promise.all(
      idsInOrder.map((id, i) => db.goals.update(id, { display_order: i, updated_at: t })),
    );
  });
}

/* ─────────────────────── Μέτρηση προόδου ─────────────────────── */

export interface GoalProgress {
  goal: Goal;
  current: number;
  target: number;
  /** 0..1 — κομμένο στο 1 για τον δακτύλιο· το `current` κρατά την αλήθεια. */
  ratio: number;
  unit: string;
  /** Μέρες ως το κλείσιμο· null σε κυλιόμενο παράθυρο (δεν έχει προθεσμία). */
  daysLeft: number | null;
}

/**
 * Τα κιλά που μετράει ένας στόχος. Σε άσκηση σωματικού βάρους είναι το πρόσθετο, εκτός αν ζητήθηκε
 * ρητά το συνολικό: «70 kg στις έλξεις» είναι τα κιλά στη ζώνη, αλλιώς ο στόχος βγαίνει
 * πετυχημένος με το πρώτο σκέτο σετ.
 */
async function goalLoad(goal: Goal): Promise<(set: SetEntry, startedAt: string) => number> {
  if (goal.load_mode !== 'total') return (set) => set.weight_kg ?? 0;
  const withBodyweight = await bodyweightLookup();
  return (set, startedAt) => {
    const resolved = withBodyweight(set, localDay(new Date(startedAt))).set;
    return (resolved.weight_kg ?? 0) + (resolved.bodyweight_kg ?? 0);
  };
}

/**
 * Υπολογίζει την πρόοδο ενός στόχου.
 *
 * Διαβάζει ΜΟΝΟ ολοκληρωμένες προπονήσεις: μια προπόνηση σε εξέλιξη θα
 * ανέβαζε τον δείκτη και μετά θα τον κατέβαζε αν την ακύρωνες.
 */
export async function getGoalProgress(goal: Goal, now: Date = new Date()): Promise<GoalProgress> {
  // Milestone (κατάκτηση skill): όλη-την-ώρα, χωρίς παράθυρο/προθεσμία. Τα
  // σκαλιά που κλείνεις μένουν κλειστά, οπότε ένα εβδομαδιαίο παράθυρο δεν
  // βγάζει νόημα — μετράμε τα συνολικά κατακτημένα σκαλιά του skill.
  if (goal.metric === 'skill_steps') {
    let cleared = 0;
    if (goal.skill_id) {
      const steps = (
        await db.skill_steps.where('skill_id').equals(goal.skill_id).toArray()
      ).filter((s) => s.deleted_at == null);
      const stepIds = new Set(steps.map((s) => s.id));
      const completions = (
        await db.user_skill_step_completions.where('user_id').equals(getCurrentUserId()).toArray()
      ).filter((r) => r.deleted_at == null && stepIds.has(r.skill_step_id));
      cleared = completions.length;
    }
    const current = cleared;
    return {
      goal,
      current,
      target: goal.target,
      ratio: goal.target > 0 ? Math.min(1, current / goal.target) : 0,
      unit: METRIC_UNIT.skill_steps,
      daysLeft: null,
    };
  }

  // Composite strength goal («5×5 @ 100kg»): πόσα sets μέσα στο παράθυρο
  // πληρούν ΚΑΙ το βάρος ΚΑΙ τις επαναλήψεις. Το `target` είναι πλήθος σετ.
  if (goal.metric === 'strength') {
    const win = goalWindow(goal.period, goal.period_anchor, now);
    let current = 0;
    if (goal.exercise_id && goal.target_weight != null && goal.target_reps != null) {
      const workouts = (
        await db.workouts.where('user_id').equals(getCurrentUserId()).toArray()
      ).filter(
        (w) =>
          w.deleted_at == null &&
          w.ended_at != null &&
          w.started_at >= win.start.toISOString() &&
          w.started_at < win.end.toISOString(),
      );
      const startById = new Map(workouts.map((w) => [w.id, w.started_at]));
      if (startById.size > 0) {
        const sets = (await db.sets.where('workout_id').anyOf([...startById.keys()]).toArray()).filter(
          (s) =>
            s.deleted_at == null &&
            s.set_type !== 'warmup' &&
            !s.is_warmup &&
            s.exercise_id === goal.exercise_id,
        );
        const loadOf = await goalLoad(goal);
        current = sets.filter(
          (s) =>
            loadOf(s, startById.get(s.workout_id)!) >= goal.target_weight! &&
            (s.reps ?? 0) >= goal.target_reps!,
        ).length;
      }
    }
    return {
      goal,
      current,
      target: goal.target,
      ratio: goal.target > 0 ? Math.min(1, current / goal.target) : 0,
      unit: '',
      daysLeft: win.daysLeft,
    };
  }

  // Στόχος βάρους («70 kg weighted pull-up»): το περισσότερο που έχεις σηκώσει, όποτε κι αν έγινε.
  if (goal.metric === 'top_weight') {
    let best = 0;
    if (goal.exercise_id) {
      // Scope στα ΔΙΚΑ σου workouts: τα sets δεν έχουν user_id, οπότε ένα
      // builtin exercise (κοινό) θα διέρρεε τα βαριά σετ άλλου προφίλ.
      const startById = new Map(
        (await db.workouts.where('user_id').equals(getCurrentUserId()).toArray())
          .filter((w) => w.deleted_at == null)
          .map((w) => [w.id, w.started_at]),
      );
      const sets = (await db.sets.where('exercise_id').equals(goal.exercise_id).toArray()).filter(
        (s) =>
          s.deleted_at == null &&
          s.set_type !== 'warmup' &&
          !s.is_warmup &&
          startById.has(s.workout_id),
      );
      const loadOf = await goalLoad(goal);
      for (const s of sets) best = Math.max(best, loadOf(s, startById.get(s.workout_id)!));
    }
    const current = Math.round(best * 10) / 10;
    return {
      goal,
      current,
      target: goal.target,
      ratio: goal.target > 0 ? Math.min(1, current / goal.target) : 0,
      unit: METRIC_UNIT.top_weight,
      daysLeft: null,
    };
  }

  const win = goalWindow(goal.period, goal.period_anchor, now);
  const startIso = win.start.toISOString();
  const endIso = win.end.toISOString();

  const workouts = (
    await db.workouts.where('user_id').equals(getCurrentUserId()).toArray()
  ).filter(
    (w) =>
      w.deleted_at == null &&
      w.ended_at != null &&
      w.started_at >= startIso &&
      w.started_at < endIso &&
      (goal.activity_key == null || w.activity_kind === goal.activity_key),
  );

  let current = 0;

  // Custom tracker: άθροισμα των entries μέσα στο παράθυρο (scoped στον χρήστη
  // και στον tracker του στόχου). Append-only → καθαρό sync + windowed reset.
  if (goal.metric === 'custom') {
    if (goal.custom_tracker_id) {
      const entries = (
        await db.custom_tracker_entries.where('tracker_id').equals(goal.custom_tracker_id).toArray()
      ).filter(
        (e) =>
          e.deleted_at == null &&
          e.user_id === getCurrentUserId() &&
          e.logged_at >= startIso &&
          e.logged_at < endIso,
      );
      current = entries.reduce((a, e) => a + e.amount, 0);
    }
    current = Math.round(current * 10) / 10;
    return {
      goal,
      current,
      target: goal.target,
      ratio: goal.target > 0 ? Math.min(1, current / goal.target) : 0,
      unit: METRIC_UNIT.custom,
      daysLeft: win.daysLeft,
    };
  }

  if (goal.metric === 'sessions') {
    // Στοχευμένο σε άσκηση («κάνε bench 2×/εβδομάδα») → μέτρα ΠΡΟΠΟΝΗΣΕΙΣ που
    // περιείχαν τουλάχιστον ένα σετ αυτής της άσκησης, όχι όλες.
    if (goal.exercise_id == null) {
      current = workouts.length;
    } else {
      const ids = workouts.map((w) => w.id);
      const sets =
        ids.length > 0
          ? (await db.sets.where('workout_id').anyOf(ids).toArray()).filter(
              (s) =>
                s.deleted_at == null &&
                s.set_type !== 'warmup' &&
                !s.is_warmup &&
                s.exercise_id === goal.exercise_id,
            )
          : [];
      current = new Set(sets.map((s) => s.workout_id)).size;
    }
  } else if (goal.metric === 'distance_km') {
    current = workouts.reduce((a, w) => a + (w.distance_km ?? 0), 0);
  } else if (goal.metric === 'duration_min') {
    current = workouts.reduce((a, w) => a + (w.duration_seconds ?? 0), 0) / 60;
  } else {
    // Μετρικές επιπέδου σετ — χρειάζονται τα σετ των προπονήσεων.
    const ids = new Set(workouts.map((w) => w.id));
    if (ids.size > 0) {
      const sets = (await db.sets.where('workout_id').anyOf([...ids]).toArray()).filter(
        (s) =>
          s.deleted_at == null &&
          // Τα warm-up δεν είναι δουλειά προς τον στόχο — ίδιος κανόνας με τα PR.
          // Ελέγχουμε και τα δύο πεδία: το `set_type` είναι το σύγχρονο, αλλά
          // το `is_warmup` μπορεί να στέκει μόνο του σε χειροκίνητα δεδομένα.
          s.set_type !== 'warmup' &&
          !s.is_warmup &&
          (goal.exercise_id == null || s.exercise_id === goal.exercise_id),
      );
      if (goal.metric === 'sets') current = sets.length;
      else if (goal.metric === 'reps')
        // Κύριες + mini-reps rest-pause — ίδιος ορισμός με το setVolume.
        current = sets.reduce((a, s) => a + setReps(s), 0);
      else if (goal.metric === 'volume_kg') {
        const withBodyweight = await bodyweightLookup();
        const dayById = new Map(workouts.map((w) => [w.id, localDay(new Date(w.started_at))]));
        current = sets.reduce(
          (a, s) => a + setVolume(withBodyweight(s, dayById.get(s.workout_id)!).set),
          0,
        );
      }
    }
  }

  current = Math.round(current * 10) / 10;

  return {
    goal,
    current,
    target: goal.target,
    ratio: goal.target > 0 ? Math.min(1, current / goal.target) : 0,
    unit: METRIC_UNIT[goal.metric],
    daysLeft: win.daysLeft,
  };
}

/** Πρόοδος για όλους τους ενεργούς στόχους, με τη σειρά που τους έβαλε ο χρήστης. */
export async function getAllGoalProgress(
  now: Date = new Date(),
  includeArchived = false,
): Promise<GoalProgress[]> {
  const goals = await listGoals(includeArchived);
  // ΟΧΙ `goals.map(getGoalProgress)`: το .map περνά και τον δείκτη, που θα
  // κατέληγε στην παράμετρο `now` ως αριθμός.
  return Promise.all(goals.map((g) => getGoalProgress(g, now)));
}
