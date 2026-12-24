/**
 * Τι πρέπει να έχει μια ξένη γραμμή (αρχείο ή sync) για να ανοίγουν οι σελίδες.
 *
 * Ο server κρατά τις γραμμές χωρίς να τις διαβάζει, και ένα αρχείο το γράφει ο καθένας:
 * μία άσκηση χωρίς όνομα έριχνε την Αρχική, και με το sync σε κάθε συσκευή.
 */
import { BUILTIN_GOAL_PERIODS, type GoalPeriod } from './types';
import type { AnyRow } from './uniqueMerge';

const isText = (value: unknown): value is string => typeof value === 'string';
const isDate = (value: unknown) => isText(value) && !Number.isNaN(Date.parse(value));
const listOf = (check: (value: unknown) => boolean) => (value: unknown) =>
  Array.isArray(value) && value.every(check);

const CHECKS = {
  text: isText,
  number: Number.isFinite,
  date: isDate,
  /** Τοπική μέρα, YYYY-MM-DD. */
  day: (value: unknown) => isDate(value) && /^\d{4}-\d\d-\d\d$/.test(String(value)),
  texts: listOf(isText),
  numbers: listOf(Number.isFinite),
  /** Από 1 ως 5· το 0 δεν δείχνει τίποτα. */
  feel: (value: unknown) => [0, 1, 2, 3, 4, 5].includes(value as number),
  period: (value: unknown) => BUILTIN_GOAL_PERIODS.includes(value as GoalPeriod),
  unit: (value: unknown) => value === 'kg' || value === 'lb',
  cards: listOf((card) => isText((card as { key?: unknown } | null)?.key)),
};

type Kind = keyof typeof CHECKS;
/** Τύπος → πεδία. Με `?` το πεδίο μπορεί να λείπει ή να είναι null. */
type Shape = Partial<Record<Kind | `${Kind}?`, string>>;

/** Λείπουν τα ναι/όχι: όποια τιμή κι αν έχουν, η σελίδα ανοίγει. */
export const SHAPES: Record<string, Shape> = {
  users: { 'text?': 'email display_name units bodyweight_unit language' },
  exercises: {
    text: 'name',
    texts: 'equipment',
    'text?': 'user_id category movement_type default_unit notes',
  },
  workouts: {
    text: 'user_id activity_kind',
    date: 'started_at',
    'date?': 'ended_at',
    'number?': 'duration_seconds distance_km',
    'feel?': 'feel',
    'text?': 'workout_type program_id program_day_id notes',
  },
  sets: {
    text: 'workout_id exercise_id set_type',
    date: 'created_at',
    numbers: 'rest_pause_reps',
    'number?': 'set_number weight_kg bodyweight_kg reps hold_seconds rpe rir rest_seconds',
    'text?': 'tempo group_id notes',
  },
  personal_records: {
    text: 'user_id type',
    date: 'achieved_at',
    'number?': 'value reps weight_kg bodyweight_kg',
    'text?': 'exercise_id activity_kind workout_id set_id',
  },
  skills: {
    text: 'name',
    'number?': 'difficulty display_order',
    'text?': 'user_id category short_code description ultimate_goal',
  },
  skill_steps: {
    text: 'skill_id name',
    texts: 'prerequisites',
    'number?': 'step_number target_value added_weight_kg',
    'text?': 'description target_type target_unit benchmark_video_url',
  },
  user_skill_progress: {
    text: 'user_id skill_id',
    date: 'updated_at',
    'date?': 'started_at mastered_at',
    'text?': 'current_step_id status notes',
  },
  user_skill_step_completions: {
    text: 'user_id skill_step_id',
    date: 'achieved_at',
    'number?': 'achieved_value added_weight_kg',
    'text?': 'workout_id notes',
  },
  app_settings: {
    text: 'user_id',
    'number?': 'default_rest_timer_seconds',
    'text?': 'reminder_time theme body_consent_at',
    'unit?': 'weight_unit',
    'numbers?': 'reminder_days',
    'texts?': 'steps_not_yet',
    'cards?': 'dashboard_cards',
  },
  body_metrics: {
    text: 'user_id',
    day: 'date',
    'number?':
      'weight_kg calories_in calories_out protein_g carbs_g fat_g body_fat_pct steps ' +
      'waist_cm chest_cm hips_cm arm_cm forearm_cm thigh_cm calf_cm neck_cm',
    'text?': 'notes',
  },
  programs: {
    text: 'user_id name',
    'number?': 'display_order target_sessions_per_week',
    'text?': 'description activity_kind',
  },
  program_days: { text: 'program_id name', 'number?': 'position' },
  program_exercises: {
    text: 'program_id exercise_id set_type',
    'number?': 'position target_sets target_reps target_weight_kg target_hold_seconds',
    'text?': 'program_day_id group_key notes',
  },
  activities: {
    text: 'key label',
    'number?': 'display_order',
    'text?': 'user_id icon dot_class',
  },
  goals: {
    text: 'user_id metric period_anchor',
    period: 'period',
    'number?': 'target target_weight target_reps manual_value display_order',
    'text?': 'label activity_key exercise_id skill_id load_mode custom_tracker_id',
  },
  custom_trackers: { text: 'user_id name', 'text?': 'unit', 'number?': 'display_order' },
  custom_tracker_entries: { text: 'user_id tracker_id', number: 'amount', date: 'logged_at' },
  scheduled_sessions: {
    text: 'user_id',
    day: 'date',
    'text?': 'title status time program_id program_day_id activity_kind notes workout_id',
  },
};

const EVERY_ROW: Shape = { text: 'id', 'date?': 'created_at updated_at deleted_at' };

/**
 * Πεδία που δεν υπήρχαν σε παλιά αντίγραφα και παλιές εκδόσεις. Ίδιες τιμές με τα
 * `upgrade()` του schema.ts, που δεν τρέχουν σε γραμμές που φτάνουν αργότερα.
 */
const LATER_FIELDS: Record<string, AnyRow> = {
  exercises: { equipment: [] },
  workouts: { activity_kind: 'strength' },
  sets: { set_type: 'normal', rest_pause_reps: [] },
  skill_steps: { prerequisites: [] },
  program_exercises: { set_type: 'normal' },
  goals: { period_anchor: 'rolling' },
};

function withLaterFields(name: string, row: AnyRow): AnyRow {
  const missing = Object.entries(LATER_FIELDS[name] ?? {}).filter(([field]) => row[field] == null);
  return missing.length > 0 ? { ...row, ...Object.fromEntries(missing) } : row;
}

function fits(row: AnyRow, shape: Shape): boolean {
  return Object.entries(shape).every(([kind, fields]) => {
    const isOptional = kind.endsWith('?');
    const check = CHECKS[(isOptional ? kind.slice(0, -1) : kind) as Kind];
    return fields
      .split(' ')
      .every((field) => (isOptional && row[field] == null) || check(row[field]));
  });
}

export function hasId(row: unknown): row is AnyRow & { id: string } {
  const id = (row as AnyRow | null)?.id;
  return isText(id) && id !== '';
}

/** Η γραμμή έτοιμη για τη βάση, ή null αν θα έσπαγε κάποια σελίδα. */
export function readRow(name: string, row: unknown): AnyRow | null {
  if (!hasId(row)) return null;
  const full = withLaterFields(name, row);
  return fits(full, EVERY_ROW) && fits(full, SHAPES[name] ?? {}) ? full : null;
}
