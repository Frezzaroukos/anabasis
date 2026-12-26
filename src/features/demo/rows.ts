/**
 * Δέκα εβδομάδες προπόνησης ενός φανταστικού αθλητή, όπως θα τις έστελνε ο server
 * σε καινούρια συσκευή. Για το «Δες το μέσα», τα στιγμιότυπα και τους ελέγχους εμφάνισης.
 *
 * Με πλήρη ονόματα αρχείων στα imports, γιατί το διαβάζει και το Node.
 */
import { SEED_EXERCISES, SEED_SKILL_STEPS } from '../../lib/db/seeds.ts';
import type { SkillStep } from '../../lib/db/types.ts';

/** Ο ίδιος με το public/demo-init.js. */
export const USER_ID = '00000000-0000-4000-8000-000000000001';

type Language = 'en' | 'el';
interface PlannedSet {
  load?: number;
  value: number;
}
type PlannedExercise = [name: string, sets: PlannedSet[], unit?: 'hold'];
interface Session {
  key: string;
  day: number;
  kind?: string;
  name: Record<Language, string>;
  plan: (week: number) => PlannedExercise[];
}
type Fields = Record<string, unknown>;

const WEEKS = 10;
const MINUTE = 60_000;

const exerciseId = (name: string) => SEED_EXERCISES.find((exercise) => exercise.name === name)!.id;
const sets = (reps: number[], load?: number): PlannedSet[] =>
  reps.map((value) => ({ load, value }));

/** Ανά εβδομάδα: πρόσθετα ή συνολικά κιλά. Η τελευταία τιμή είναι η τρέχουσα. */
const LOADS = {
  pullUp: [15, 17.5, 17.5, 20, 20, 22.5, 25, 25, 27.5, 30],
  dip: [20, 22.5, 25, 25, 27.5, 30, 30, 32.5, 35, 37.5],
  press: [37.5, 37.5, 40, 40, 40, 42.5, 42.5, 42.5, 45, 45],
  squat: [80, 82.5, 85, 87.5, 90, 90, 92.5, 95, 97.5, 100],
  row: [55, 55, 57.5, 60, 60, 62.5, 62.5, 65, 65, 67.5],
};
const HOLDS = [6, 7, 8, 8, 10, 10, 6, 7, 7, 8];

/** Οι προπονήσεις κάθε εβδομάδας· `day` = μέρες μετά τη Δευτέρα. */
const SESSIONS: Session[] = [
  {
    key: 'volume',
    day: 0,
    name: { en: 'Upper volume', el: 'Πάνω, όγκος' },
    plan: (w) => [
      ['Pull-ups', sets([12, 11, 10, 10].map((r) => r - (w < 5 ? 2 : 0)))],
      ['Push-ups', sets([25, 22, 20])],
      ['Barbell Row', sets([8, 8, 8], LOADS.row[w])],
    ],
  },
  {
    key: 'legs',
    day: 1,
    name: { en: 'Legs', el: 'Πόδια' },
    plan: (w) => [
      ['Back Squat', sets([5, 5, 5], LOADS.squat[w])],
      ['Pistol Squat', sets([8, 8, 7])],
      ['Hanging Leg Raise', sets([12, 10, 10])],
    ],
  },
  {
    key: 'skills',
    day: 3,
    kind: 'skill',
    name: { en: 'Front lever', el: 'Front lever' },
    plan: (w) => [
      ['Front Lever', sets([0, 0, -1, -1, -2].map((d) => HOLDS[w]! + d)), 'hold'],
      ['L-Sit', sets([20, 18, 15]), 'hold'],
    ],
  },
  {
    key: 'strength',
    day: 4,
    name: { en: 'Upper strength', el: 'Πάνω, δύναμη' },
    plan: (w) => [
      ['Weighted Pull-ups', sets([5, 5, 5, 4], LOADS.pullUp[w])],
      ['Weighted Dips', sets([6, 6, 5], LOADS.dip[w])],
      ['Overhead Press', sets([8, 8, 7], LOADS.press[w])],
    ],
  },
];

/** Άσκηση που είχε φτιάξει ο ίδιος πριν μπει έτοιμη με το ίδιο όνομα. */
export const ownExercises = () => {
  const twin = SEED_EXERCISES.find((exercise) => exercise.name === 'Lunges')!;
  return [{ ...twin, id: 'demo-own-lunges', user_id: USER_ID }];
};

/** Η τρίτη Παρασκευή του μήνα, απόγευμα: το ημερολόγιο έχει πάντα κάτι να δείξει. */
export function demoNow(today = new Date()) {
  const date = new Date(today.getFullYear(), today.getMonth(), 15, 18, 40);
  date.setDate(15 + ((5 - date.getDay() + 7) % 7));
  return date;
}

const localDate = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

/**
 * `now`: Παρασκευή. `inProgress`: η σημερινή προπόνηση είναι ανοιχτή, με τα δύο
 * πρώτα σετ γραμμένα.
 */
export function demoRows(
  now: Date,
  { language = 'en', inProgress = false }: { language?: Language; inProgress?: boolean } = {},
) {
  const stamp = now.toISOString();
  const row = (fields: Fields) => ({
    user_id: USER_ID,
    created_at: stamp,
    updated_at: stamp,
    deleted_at: null,
    ...fields,
  });
  const daysAgo = (days: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() - days);
    date.setHours(hour, 0, 0, 0);
    return date;
  };

  const workouts: Fields[] = [];
  const setRows: Fields[] = [];
  const program = 'demo-program';
  for (let w = 0; w < WEEKS; w += 1) {
    for (const [index, session] of SESSIONS.entries()) {
      const ago = (WEEKS - 1 - w) * 7 + (SESSIONS.at(-1)!.day - session.day);
      const open = ago === 0;
      if (open && !inProgress) continue;
      const start = open ? new Date(now.getTime() - 14 * MINUTE) : daysAgo(ago, 18);
      const id = `demo-${w}-${session.key}`;
      const minutes = 52 + ((w * 7 + index * 5) % 16);
      const at = (minute: number) => new Date(start.getTime() + minute * MINUTE).toISOString();
      workouts.push(
        row({
          id,
          started_at: at(0),
          ended_at: open ? null : at(minutes),
          duration_seconds: open ? null : minutes * 60,
          notes: null,
          workout_type: session.name[language],
          activity_kind: session.kind ?? 'strength',
          program_id: program,
          program_day_id: `demo-day-${session.key}`,
          distance_km: null,
          feel: open ? null : [3, 4, 4, 5][(w + index) % 4],
          created_at: at(0),
          updated_at: at(open ? 0 : minutes),
        }),
      );
      session.plan(w).forEach(([name, plan, unit], e) => {
        const done = open ? (e === 0 ? plan.slice(0, 2) : []) : plan;
        done.forEach(({ load, value }, s) => {
          setRows.push(
            row({
              id: `${id}-${e}-${s}`,
              workout_id: id,
              exercise_id: exerciseId(name),
              set_number: s + 1,
              weight_kg: load ?? null,
              bodyweight_kg: 74.5,
              reps: unit === 'hold' ? null : value,
              rest_pause_reps: [],
              hold_seconds: unit === 'hold' ? value : null,
              rpe: null,
              rir: null,
              tempo: null,
              is_warmup: false,
              is_failure: false,
              set_type: 'normal',
              group_id: null,
              notes: null,
              rest_seconds: null,
              created_at: at(e * 16 + s * 4),
              updated_at: at(e * 16 + s * 4),
            }),
          );
        });
      });
    }
  }

  const days = SESSIONS.map((session, position) =>
    row({
      id: `demo-day-${session.key}`,
      program_id: program,
      name: session.name[language],
      position,
    }),
  );
  const planned = SESSIONS.flatMap((session) =>
    session.plan(WEEKS - 1).map(([name, plan, unit], position) =>
      row({
        id: `demo-plan-${session.key}-${position}`,
        program_id: program,
        program_day_id: `demo-day-${session.key}`,
        exercise_id: exerciseId(name),
        position,
        target_sets: plan.length,
        target_reps: unit === 'hold' ? null : plan[0]!.value,
        target_weight_kg: plan[0]!.load ?? null,
        target_hold_seconds: unit === 'hold' ? plan[0]!.value : null,
        set_type: 'normal',
        group_key: null,
        notes: null,
      }),
    ),
  );

  const goal = (id: string, fields: Fields, display_order: number) =>
    row({
      id,
      label: null,
      period: 'week',
      period_anchor: 'calendar',
      activity_key: null,
      exercise_id: null,
      skill_id: null,
      target_weight: null,
      target_reps: null,
      load_mode: null,
      custom_tracker_id: null,
      display_order,
      is_archived: false,
      ...fields,
    });

  const [tuck, advancedTuck, oneLeg] = SEED_SKILL_STEPS.filter((step) =>
    step.skill_id.endsWith('002'),
  ) as [SkillStep, SkillStep, SkillStep];
  const cleared = (step: SkillStep, days: number) =>
    row({
      id: `demo-done-${step.step_number}`,
      skill_step_id: step.id,
      achieved_value: step.target_value,
      added_weight_kg: null,
      achieved_at: daysAgo(days, 18).toISOString(),
      workout_id: null,
      notes: null,
    });

  return {
    users: [
      row({
        id: USER_ID,
        email: null,
        display_name: language === 'el' ? 'Νίκη' : 'Nicky',
        units: 'metric',
        bodyweight_unit: 'kg',
        language,
        schema_version: 19,
        is_pro: false,
        pro_expires_at: null,
      }),
    ],
    workouts,
    sets: setRows,
    programs: [
      row({
        id: program,
        name: language === 'el' ? 'Βασικά με βάρος' : 'Weighted basics',
        description: null,
        activity_kind: 'strength',
        display_order: 0,
        target_sessions_per_week: 4,
        is_archived: false,
      }),
    ],
    program_days: days,
    program_exercises: planned,
    exercises: ownExercises(),
    goals: [
      goal(
        'demo-goal-pull-up',
        {
          metric: 'strength',
          target: 1,
          period: 'all',
          exercise_id: exerciseId('Weighted Pull-ups'),
          target_weight: 40,
          target_reps: 5,
          load_mode: 'added',
        },
        0,
      ),
      goal('demo-goal-sessions', { metric: 'sessions', target: 4 }, 1),
      goal(
        'demo-goal-lever',
        { metric: 'skill_steps', target: 5, period: 'all', skill_id: oneLeg.skill_id },
        2,
      ),
    ],
    body_metrics: Array.from({ length: WEEKS }, (_, week) => {
      const date = daysAgo(week * 7 + 4, 8);
      return row({
        id: `demo-body-${week}`,
        date: localDate(date),
        weight_kg: Number((74.5 + week * 0.2).toFixed(1)),
        calories_in: null,
        calories_out: null,
        protein_g: null,
        carbs_g: null,
        fat_g: null,
        body_fat_pct: null,
        steps: null,
        notes: null,
      });
    }),
    user_skill_progress: [
      row({
        id: 'demo-lever',
        skill_id: oneLeg.skill_id,
        current_step_id: oneLeg.id,
        status: 'in_progress',
        started_at: daysAgo(64, 18).toISOString(),
        mastered_at: null,
        notes: null,
      }),
    ],
    user_skill_step_completions: [cleared(tuck, 50), cleared(advancedTuck, 29)],
  };
}
