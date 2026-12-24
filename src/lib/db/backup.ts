/**
 * Backup / restore — η ΜΟΝΗ γραμμή άμυνας ενός offline-first app χωρίς
 * υποχρεωτικό backend. Ζει ξεχωριστά από το `queries.ts` (που κάθεται στο όριο
 * του oxc parser) και re-exported από εκεί για συμβατότητα.
 *
 * Δύο διαδρομές εξαγωγής, με ΔΙΑΦΟΡΕΤΙΚΟ σκοπό — και το format το δηλώνει ρητά
 * στο `scope`, ώστε ούτε ο χρήστης ούτε το import να μπερδεύονται:
 *   - `exportProfile()` → ΜΟΝΟ το τρέχον προφίλ (η προεπιλογή του UI). Ό,τι
 *     δείχνει η σελίδα «Τα δεδομένα σου» είναι ακριβώς ό,τι φεύγει.
 *   - `exportAll()`     → και τα παλιά προφίλ της συσκευής που δεν έχουν λογαριασμό
 *     (πλήρης μετακόμιση). Λογαριασμός άλλου δεν βγαίνει ποτέ.
 *
 * Το παλιό `exportAll` έβγαζε σιωπηλά ΚΑΙ τα άλλα προφίλ ενώ το UI έλεγε «your
 * data» — διαρροή ιδιωτικότητας σε κοινόχρηστη συσκευή (Codex audit §2).
 */
import { requestFullPush } from '../sync/cursors';
import { otherAccounts } from './accountProfiles';
import { builtinEdits } from './builtins';
import { CHILD_TABLES } from './profileData';
import { db } from './schema';
import { getCurrentUserId } from './session';
import { USER_DATA_TABLES } from './queries';
import { rebuildRecords } from './prDatesMigration';
import { mergeRows, updatedAtMs, type AnyRow, type AnyTable, type MergeStats } from './uniqueMerge';

const now = () => new Date().toISOString();

/** Τρέχουσα έκδοση format. v1→8 πίνακες, v2→19 πίνακες (v19 planner), v3→+scope/profile_id. */
export const BACKUP_VERSION = 3;

export type BackupScope = 'profile' | 'device';

/** Τα προφίλ που μπορεί να πάρει μαζί του όποιος είναι μπροστά στη συσκευή. */
export async function exportableProfiles(): Promise<string[]> {
  const others = otherAccounts(getCurrentUserId());
  return (await db.users.toCollection().primaryKeys()).filter((id) => !others.has(id));
}

/** Σε κοινόχρηστη συσκευή μένουν γραμμές άλλου λογαριασμού που δεν πρόλαβαν να ανέβουν. */
function withoutOthers(data: Record<string, AnyRow[]>): Record<string, AnyRow[]> {
  const others = otherAccounts(getCurrentUserId());
  if (others.size === 0) return data;
  const isTheirs = (name: string, row: AnyRow) =>
    others.has(String(name === 'users' ? row.id : row.user_id));
  const kept = (name: string) => data[name]!.filter((row) => !isTheirs(name, row));
  const theirIds = (name: string) =>
    new Set(data[name]!.filter((row) => isTheirs(name, row)).map((row) => row.id));
  const mine = Object.fromEntries(Object.keys(data).map((name) => [name, kept(name)]));
  for (const [name, { parent, key }] of Object.entries(CHILD_TABLES)) {
    const theirs = theirIds(parent);
    mine[name] = mine[name]!.filter((row) => !theirs.has(row[key]));
  }
  return mine;
}

/** Όλα τα προφίλ της συσκευής σε ένα αρχείο, εκτός από λογαριασμούς άλλων. */
export async function exportAll(): Promise<string> {
  const tables = Object.entries(USER_DATA_TABLES() as unknown as Record<string, AnyTable>);
  const rows = await Promise.all(tables.map(([, table]) => table.toArray()));
  const data = withoutOthers(Object.fromEntries(tables.map(([name], i) => [name, rows[i]!])));
  return JSON.stringify(
    { format: 'anabasis-backup', version: BACKUP_VERSION, scope: 'device', exported_at: now(), data },
    null,
    2,
  );
}

/**
 * Backup ΜΟΝΟ του συγκεκριμένου προφίλ (default: του ενεργού). Από τα έτοιμα
 * (exercises/skills/activities) μπαίνει μόνο ό,τι άλλαξε ο χρήστης: τα υπόλοιπα
 * υπάρχουν σε κάθε συσκευή. Οι τέσσερις πίνακες χωρίς δικό τους `user_id` (`sets`, `skill_steps`,
 * `program_days`, `program_exercises`) μαζεύονται μέσω του γονέα τους — ΙΔΙΟ
 * μοτίβο ιδιοκτησίας με το `deleteProfile`/`migrateProfileUserId`.
 */
export async function exportProfile(userId: string = getCurrentUserId()): Promise<string> {
  const [
    users, exercises, workouts, personal_records, skills,
    user_skill_progress, user_skill_step_completions, app_settings,
    body_metrics, programs, activities, goals,
    custom_trackers, custom_tracker_entries, scheduled_sessions,
  ] = await Promise.all([
    db.users.where('id').equals(userId).toArray(),
    db.exercises.where('user_id').equals(userId).toArray(),
    db.workouts.where('user_id').equals(userId).toArray(),
    db.personal_records.where('user_id').equals(userId).toArray(),
    db.skills.where('user_id').equals(userId).toArray(),
    db.user_skill_progress.where('user_id').equals(userId).toArray(),
    db.user_skill_step_completions.where('user_id').equals(userId).toArray(),
    db.app_settings.where('user_id').equals(userId).toArray(),
    db.body_metrics.where('user_id').equals(userId).toArray(),
    db.programs.where('user_id').equals(userId).toArray(),
    db.activities.where('user_id').equals(userId).toArray(),
    db.goals.where('user_id').equals(userId).toArray(),
    db.custom_trackers.where('user_id').equals(userId).toArray(),
    db.custom_tracker_entries.where('user_id').equals(userId).toArray(),
    db.scheduled_sessions.where('user_id').equals(userId).toArray(),
  ]);

  // Child tables: ανήκουν μέσω parent id, όχι μέσω δικού τους user_id.
  const workoutIds = new Set(workouts.map((w) => w.id));
  const skillIds = new Set(skills.map((s) => s.id));
  const programIds = new Set(programs.map((p) => p.id));
  const [allSets, allSkillSteps, allProgramDays, allProgramExercises] = await Promise.all([
    db.sets.toArray(),
    db.skill_steps.toArray(),
    db.program_days.toArray(),
    db.program_exercises.toArray(),
  ]);
  const sets = allSets.filter((s) => workoutIds.has(s.workout_id));
  const skill_steps = allSkillSteps.filter((s) => skillIds.has(s.skill_id));
  const program_days = allProgramDays.filter((d) => programIds.has(d.program_id));
  const program_exercises = allProgramExercises.filter((e) => programIds.has(e.program_id));
  const edits = await builtinEdits();

  const data = {
    users,
    exercises: [...exercises, ...edits.exercises],
    workouts, sets, personal_records,
    skills: [...skills, ...edits.skills],
    skill_steps: [...skill_steps, ...edits.skill_steps],
    user_skill_progress, user_skill_step_completions, app_settings, body_metrics,
    programs, program_days, program_exercises,
    activities: [...activities, ...edits.activities],
    goals, custom_trackers, custom_tracker_entries, scheduled_sessions,
  };
  return JSON.stringify(
    {
      format: 'anabasis-backup',
      version: BACKUP_VERSION,
      scope: 'profile',
      profile_id: userId,
      exported_at: now(),
      data,
    },
    null,
    2,
  );
}

export interface ImportResult {
  ok: boolean;
  message: string;
  counts?: Record<string, number>;
  /** Πόσα rows αγνοήθηκαν επειδή η βάση είχε ΝΕΟΤΕΡΗ έκδοσή τους (LWW). */
  skipped?: number;
  /** Πόσα έμειναν έξω επειδή δεν διαβάζονται. */
  broken?: number;
}

/** Στεγνή προεπισκόπηση του τι θα κάνει ένα import, χωρίς καμία εγγραφή. */
export interface ImportPreview {
  ok: boolean;
  /** error key όταν `ok === false` */
  message?: string;
  version?: number;
  scope?: BackupScope;
  /** Όταν scope='profile': το προφίλ από το οποίο εξήχθη (για προειδοποίηση merge). */
  profileId?: string;
  /** νέα rows (δεν υπάρχουν τοπικά) */
  add: number;
  /** rows που θα ενημερωθούν (το αρχείο είναι νεότερο) */
  update: number;
  /** rows που θα κρατηθούν ως έχουν (η τοπική έκδοση είναι νεότερη/ίδια) */
  skip: number;
  /** rows που δεν διαβάζονται και θα μείνουν έξω */
  broken: number;
  perTable?: Record<string, { add: number; update: number; skip: number }>;
}

interface ParsedBackup {
  format: string;
  version?: number;
  scope?: BackupScope;
  profile_id?: string;
  data: Record<string, AnyRow[]>;
}

type ParseOk = { ok: true; backup: ParsedBackup };
type ParseErr = { ok: false; error: string };

/** Κοινή επικύρωση για import + preview: format, data, και version gate. */
function parseBackup(json: string): ParseOk | ParseErr {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: 'invalidJson' };
  }
  const b = parsed as Partial<ParsedBackup>;
  if (b?.format !== 'anabasis-backup' || !b.data || typeof b.data !== 'object') {
    return { ok: false, error: 'notABackup' };
  }
  const version = typeof b.version === 'number' ? b.version : 1;
  // Δεν διαβάζουμε format νεότερο από αυτό που ξέρουμε — θα παρερμηνεύαμε πεδία.
  if (version > BACKUP_VERSION) {
    return { ok: false, error: 'backupTooNew' };
  }
  return { ok: true, backup: b as ParsedBackup };
}

/**
 * Ό,τι έχει το αρχείο γίνεται δικό σου, όπως λέει και η προεπισκόπηση: παλιός
 * λογαριασμός, ή όλα τα προφίλ μιας συσκευής. Γραμμές με ξένο `user_id` θα
 * έμπαιναν στη βάση και δεν θα φαίνονταν πουθενά.
 */
function claimOwnership(data: Record<string, AnyRow[]>, me: string): Record<string, AnyRow[]> {
  return Object.fromEntries(
    Object.entries(data).map(([name, rows]) => {
      if (!Array.isArray(rows)) return [name, rows];
      if (name === 'users') return [name, ownProfile(rows, me)];
      return [
        name,
        rows.map((r) => (typeof r?.user_id === 'string' ? { ...r, user_id: me } : r)),
      ];
    }),
  );
}

/** Τα ρεκόρ δεν χάνονται: ξαναβγαίνουν από τα σετ μετά την επαναφορά. */
function stripBody(data: Record<string, AnyRow[]>): Record<string, AnyRow[]> {
  const sets = Array.isArray(data.sets) ? data.sets : [];
  return {
    ...data,
    body_metrics: [],
    personal_records: [],
    sets: sets.map((set) => ({ ...set, bodyweight_kg: null })),
  };
}

/** Ο λογαριασμός έχει ένα όνομα: το δικό του αν υπάρχει στο αρχείο, αλλιώς το πιο πρόσφατο. */
function ownProfile(rows: AnyRow[], me: string): AnyRow[] {
  const newestFirst = [...rows].sort(
    (a, b) => updatedAtMs(b?.updated_at) - updatedAtMs(a?.updated_at),
  );
  const row = rows.find((r) => r?.id === me) ?? newestFirst[0];
  return row ? [{ ...row, id: me }] : [];
}

type TableStats = Record<string, MergeStats>;

const total = (stats: TableStats, key: keyof MergeStats) =>
  Object.values(stats).reduce((n, s) => n + s[key], 0);

async function applyBackup(data: Record<string, AnyRow[]>): Promise<TableStats> {
  const tables = USER_DATA_TABLES() as unknown as Record<string, AnyTable>;
  const perTable: TableStats = {};
  for (const [name, table] of Object.entries(tables)) {
    const rows = data[name];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    perTable[name] = await mergeRows(name, table, rows);
  }
  return perTable;
}

class DryRun extends Error {}

/**
 * Προεπισκόπηση import: τρέχει το ΙΔΙΟ import και το αναιρεί, ώστε τα νούμερα
 * που βλέπει ο χρήστης να είναι αυτά που θα γίνουν. Καμία εγγραφή δεν μένει.
 */
export async function previewImport(json: string): Promise<ImportPreview> {
  const parsed = parseBackup(json);
  if (!parsed.ok) return { ok: false, message: parsed.error, add: 0, update: 0, skip: 0, broken: 0 };
  const b = parsed.backup;
  let stats: TableStats = {};
  try {
    await db.transaction('rw', Object.values(USER_DATA_TABLES()), async () => {
      stats = await applyBackup(claimOwnership(b.data, getCurrentUserId()));
      throw new DryRun();
    });
  } catch (err) {
    if (!(err instanceof DryRun)) {
      return { ok: false, message: 'importFailed', add: 0, update: 0, skip: 0, broken: 0 };
    }
  }
  const perTable = Object.fromEntries(
    Object.entries(stats).map(([name, s]) => [
      name,
      { add: s.added, update: s.updated, skip: s.skipped },
    ]),
  );
  return {
    ok: true,
    version: typeof b.version === 'number' ? b.version : 1,
    scope: b.scope,
    profileId: typeof b.profile_id === 'string' ? b.profile_id : undefined,
    add: total(stats, 'added'),
    update: total(stats, 'updated'),
    skip: total(stats, 'skipped'),
    broken: total(stats, 'broken'),
    perTable,
  };
}

/**
 * Επαναφορά από backup. Merge, όχι wipe: δεν σβήνει ό,τι δεν είναι στο αρχείο.
 * Δέχεται v1/v2/v3 (παλιά keys αγνοούνται)· απορρίπτει format νεότερο από το
 * γνωστό. Ίδιοι κανόνες με το sync (`mergeRows`): παλιό backup δεν πατά νεότερα
 * rows, και οι μοναδικοί δείκτες δεν ρίχνουν την επαναφορά. Όλο το import σε ΜΙΑ
 * transaction: ή όλα ή τίποτα.
 */
/** `withoutBody`: δεν συμφώνησε να κρατάμε βάρος και μετρήσεις, περνούν όλα τα άλλα. */
export async function importAll(
  json: string,
  { withoutBody = false } = {},
): Promise<ImportResult> {
  const parsed = parseBackup(json);
  if (!parsed.ok) return { ok: false, message: parsed.error };
  let stats: TableStats = {};
  try {
    await db.transaction('rw', Object.values(USER_DATA_TABLES()), async () => {
      const data = claimOwnership(parsed.backup.data, getCurrentUserId());
      stats = await applyBackup(withoutBody ? stripBody(data) : data);
    });
  } catch (err) {
    console.error('[import]', err);
    return { ok: false, message: 'importFailed' };
  }
  // Παλιό ιστορικό μέσα σε νέο αλλάζει και το ποιο σετ ήταν ρεκόρ τότε.
  await rebuildRecords(getCurrentUserId());
  // Οι γραμμές κρατούν την αρχική τους ώρα, άρα το κανονικό push δεν θα τις έβλεπε.
  requestFullPush();
  return {
    ok: true,
    message: 'imported',
    counts: Object.fromEntries(
      Object.entries(stats).map(([name, s]) => [name, s.added + s.updated]),
    ),
    skipped: total(stats, 'skipped'),
    broken: total(stats, 'broken'),
  };
}
