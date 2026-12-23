import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  ClipboardPaste,
  Link2,
  Plus,
  Save,
  Timer,
  Trash2,
  Weight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/dialog';
import { db, queries } from '@/lib/db';
import { getCurrentUserId } from '@/lib/db/session';
import type { Exercise, PersonalRecord, Workout } from '@/lib/db/types';
import { useWorkoutSets, useWorkoutExerciseIds } from '@/hooks/useWorkoutSets';
import { getWorkoutPlan } from '@/lib/db/schedule';
import { isEmptyDraftWorkout, isSetLoggedActivity, type SetChain } from '../utils';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  getActivity,
  getLatestBodyweight,
  localDay,
  saveBodyMetric,
  setWorkoutDate,
  updateWorkoutMeta,
} from '@/lib/db/queries';
import { useWakeLock } from '../useWakeLock';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import { SessionTimer } from './SessionTimer';
import { ExerciseCard } from './ExerciseCard';
import { AddExerciseSheet } from './AddExerciseSheet';
import { QuickPasteWorkoutSheet } from './QuickPasteWorkoutSheet';
import { readStopwatchSeconds, clearStopwatch } from '@/hooks/useManualStopwatch';
import { PlateCalculator } from './PlateCalculator';
import { RestTimerBar } from './RestTimerBar';
import { isRestTimerEnabled, startRest, stopRest } from '../restTimer';
import { summarizeWorkout } from '../summary';
import { BottomSheet } from '@/components/ui/sheet';
import { ActivityLogForm } from './ActivityLogForm';
import { useAppSettings } from '@/hooks/useAppSettings';
import { afterOverlayCloses } from '@/hooks/useOverlay';
import { formatWeight, parseWeightToKg, toDisplayWeight } from '@/lib/units';
import { subjectsWithRecord } from '@/lib/domain/prBaseline';
import { FeelPicker } from '@/components/FeelPicker';


function pendingKey(workoutId: string): string {
  return `anabasis.pendingExercises.${workoutId}`;
}

function readPendingIds(workoutId: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(pendingKey(workoutId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writePendingIds(workoutId: string, ids: string[]): void {
  try {
    globalThis.localStorage?.setItem(pendingKey(workoutId), JSON.stringify(ids));
  } catch {
    /* private mode */
  }
}

function clearPendingIds(workoutId: string): void {
  try {
    globalThis.localStorage?.removeItem(pendingKey(workoutId));
  } catch {
    /* private mode */
  }
}

interface ActiveWorkoutViewProps {
  workout: Workout;
  /** Κρυμμένη όσο ο χρήστης κοιτά άλλη σελίδα· δεν ξεστήνεται, για να μη χαθεί ό,τι έγραφε. */
  visible?: boolean;
  /** Πίσω στην υπόλοιπη εφαρμογή, με την προπόνηση ανοιχτή. */
  onMinimize?: () => void;
}

export function ActiveWorkoutView({ workout, visible = true, onMinimize }: ActiveWorkoutViewProps) {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const location = useLocation();
  const navigate = useNavigate();
  // Ρωτάμε τη ΔΡΑΣΤΗΡΙΟΤΗΤΑ αν καταγράφει σετ, αντί να ελέγχουμε ονόματα —
  // αλλιώς ένα δικό σου άθλημα δεν θα μπορούσε ποτέ να έχει σετ.
  const activity = useLiveQuery(
    () => getActivity(workout.activity_kind),
    [workout.activity_kind],
  );
  const isSetLogged = isSetLoggedActivity(activity, workout.activity_kind);
  // Σωματικό βάρος τη μέρα του workout — «φωτογραφίζεται» σε κάθε σετ άσκησης
  // σωματικού βάρους ώστε το φορτίο (bw + πρόσθετο) να είναι αληθινό στα charts.
  const bodyweightKg = useLiveQuery(
    () => getLatestBodyweight(localDay(new Date(workout.started_at))),
    [workout.started_at],
    null,
  );
  const setsQuery = useWorkoutSets(workout.id);
  const sets = useMemo(() => setsQuery ?? [], [setsQuery]);
  const persistedQuery = useWorkoutExerciseIds(workout.id);
  const persistedExerciseIds = useMemo(() => persistedQuery ?? [], [persistedQuery]);
  // Η δομή του προγράμματος, αν η προπόνηση είναι δεμένη σε ένα. Χωρίς αυτό η
  // οθόνη άνοιγε ΑΔΕΙΑ ακόμα κι όταν διάλεγες «Upper» από το ημερολόγιο.
  const plan = useLiveQuery(
    () => getWorkoutPlan(workout),
    [workout.program_id, workout.program_day_id],
    [],
  );
  // Μαζί με τις αρχειοθετημένες: ένα πρόγραμμα ή τα ήδη γραμμένα σετ μπορεί να τις έχουν.
  const exercisesQuery = useLiveQuery(() => queries.listAllExercises(), []);
  const exercises = useMemo(() => exercisesQuery ?? [], [exercisesQuery]);

  // Η οθόνη δεν πρέπει να κλειδώνει ανάμεσα σε σετ.
  useWakeLock(visible);
  // Ανοιχτό πληκτρολόγιο: η λίστα παίρνει από κάτω χώρο ίσο με αυτό, ώστε το
  // «Προσθήκη σετ» της τελευταίας άσκησης να μπορεί να ανέβει πάνω από τα πλήκτρα.
  const keyboardInsetPx = useKeyboardInset();

  // Pending = exercises added in this session that haven't received a set yet.
  // Memory-only by design: refresh discards them (sets persist).
  const [pending, setPending] = useState<Exercise[]>([]);
  const [dismissedPlanIds, setDismissedPlanIds] = useState<Set<string>>(new Set());
  const [weightedById, setWeightedById] = useState<Record<string, boolean>>({});
  const [chain, setChain] = useState<SetChain | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Το σετ που περιμένει να διαλέξεις σε ποια άσκηση ανήκει. */
  const [movingSet, setMovingSet] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [plateOpen, setPlateOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [bodyweightOpen, setBodyweightOpen] = useState(false);
  const [bodyweightInput, setBodyweightInput] = useState('');
  const [workoutType, setWorkoutType] = useState(workout.workout_type ?? '');
  const workoutTypeDirty = useRef(false);
  const [workoutNotes, setWorkoutNotes] = useState(workout.notes ?? '');
  const workoutNotesDirty = useRef(false);
  const workoutDay = localDay(new Date(workout.started_at));
  const today = localDay();

  useEffect(() => {
    if (workoutTypeDirty.current) return;
    setWorkoutType(workout.workout_type ?? '');
  }, [workout.workout_type]);

  useEffect(() => {
    if (workoutNotesDirty.current) return;
    setWorkoutNotes(workout.notes ?? '');
  }, [workout.notes]);

  const exerciseById = useMemo(() => {
    const m = new Map<string, Exercise>();
    for (const e of exercises) m.set(e.id, e);
    return m;
  }, [exercises]);

  const setsByExercise = useMemo(() => {
    const m = new Map<string, typeof sets>();
    for (const s of sets) {
      const arr = m.get(s.exercise_id) ?? [];
      arr.push(s);
      m.set(s.exercise_id, arr);
    }
    return m;
  }, [sets]);

  const planByExerciseId = useMemo(
    () => new Map(plan.map((row) => [row.exercise_id, row])),
    [plan],
  );

  const orderedIds = useMemo(() => {
    // Σειρά: (1) το πλάνο της μέρας όπως το έγραψες στο πρόγραμμα — αυτή είναι
    // η σειρά που θέλεις να δουλέψεις· (2) ό,τι λογάρισες εκτός πλάνου·
    // (3) ό,τι πρόσθεσες μόλις τώρα. Χωρίς πρόγραμμα το (1) είναι κενό και η
    // συμπεριφορά μένει ακριβώς όπως ήταν.
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      out.push(id);
    };
    for (const row of plan) {
      if (!dismissedPlanIds.has(row.exercise_id)) push(row.exercise_id);
    }
    for (const id of persistedExerciseIds) push(id);
    for (const e of pending) push(e.id);
    return out;
  }, [plan, dismissedPlanIds, persistedExerciseIds, pending]);

  // Drop pending entries once they get a set persisted.
  useEffect(() => {
    setPending((cur) => cur.filter((p) => !persistedExerciseIds.includes(p.id)));
  }, [persistedExerciseIds]);

  const onAddExercise = (ex: Exercise) => {
    if (dismissedPlanIds.has(ex.id)) {
      setDismissedPlanIds((cur) => {
        const next = new Set(cur);
        next.delete(ex.id);
        return next;
      });
    }
    if (orderedIds.includes(ex.id)) return;
    setPending((cur) => [...cur, ex]);
    setWeightedById((cur) => ({
      ...cur,
      [ex.id]: !ex.is_bodyweight, // BW exercises default to bodyweight mode
    }));
  };

  const onRemoveEmptyExercise = (id: string) => {
    setPending((cur) => cur.filter((p) => p.id !== id));
    if (planByExerciseId.has(id)) {
      setDismissedPlanIds((cur) => new Set(cur).add(id));
    }
  };

  // Quick start από το Calendar (π.χ. «Σπίτι · bodyweight») φέρνει ονόματα
  // ασκήσεων. Τα προσθέτουμε ΜΙΑ φορά στο pending του active session, ώστε ο
  // χρήστης να βρει έτοιμες τις ασκήσεις χωρίς να ψάχνει στο picker.
  const seededRef = useRef(false);
  const seededIds = useRef(new Set<string>());
  useEffect(() => {
    if (seededRef.current) return;
    const names = (location.state as { seedExercises?: string[] } | null)?.seedExercises;
    if (!names?.length || exercises.length === 0) return;
    const seeded = names
      .map((name) => exercises.find((ex) => ex.name === name && !ex.is_archived))
      .filter((ex): ex is Exercise => ex != null);
    if (seeded.length === 0) return;
    seededRef.current = true;
    for (const ex of seeded) seededIds.current.add(ex.id);
    setPending((cur) => [
      ...cur,
      ...seeded.filter((ex) => !orderedIds.includes(ex.id) && !cur.some((p) => p.id === ex.id)),
    ]);
    setWeightedById((cur) => {
      const next = { ...cur };
      for (const ex of seeded) if (!(ex.id in next)) next[ex.id] = !ex.is_bodyweight;
      return next;
    });
    // Μία φορά: με refresh ή «πίσω» θα ξαναγύριζαν και όσες αφαίρεσε ο χρήστης.
    navigate(location.pathname, { replace: true });
  }, [exercises, location.pathname, location.state, navigate, orderedIds]);

  useEffect(() => {
    if (!bodyweightOpen) return;
    setBodyweightInput(
      bodyweightKg != null ? String(toDisplayWeight(bodyweightKg, unit, 'body')) : '',
    );
  }, [bodyweightOpen, bodyweightKg, unit]);

  const onSaveBodyweight = () => {
    const value = Number(bodyweightInput.replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return;
    void saveBodyMetric(localDay(new Date(workout.started_at)), {
      weight_kg: parseWeightToKg(value, unit),
    });
    setBodyweightOpen(false);
  };

  const onWorkoutTypeBlur = () => {
    if (!workoutTypeDirty.current) return;
    const trimmed = workoutType.trim();
    void queries.setWorkoutType(workout.id, trimmed === '' ? null : trimmed);
  };

  const onWorkoutNotesBlur = () => {
    if (!workoutNotesDirty.current) return;
    const trimmed = workoutNotes.trim();
    void updateWorkoutMeta(workout.id, { notes: trimmed === '' ? null : trimmed });
  };

  const pendingHydrated = useRef(false);
  useEffect(() => {
    if (pendingHydrated.current || exercises.length === 0) return;
    pendingHydrated.current = true;
    const ids = readPendingIds(workout.id);
    if (ids.length === 0) return;
    const loaded = ids
      .map((id) => exerciseById.get(id))
      .filter((ex): ex is Exercise => ex != null);
    if (loaded.length === 0) return;
    setPending((cur) => [...cur, ...loaded.filter((ex) => !cur.some((p) => p.id === ex.id))]);
    setWeightedById((cur) => {
      const next = { ...cur };
      for (const ex of loaded) if (!(ex.id in next)) next[ex.id] = !ex.is_bodyweight;
      return next;
    });
  }, [exerciseById, exercises.length, workout.id]);

  useEffect(() => {
    if (!pendingHydrated.current) return;
    writePendingIds(workout.id, pending.map((ex) => ex.id));
  }, [pending, workout.id]);

  const exerciseIdsKey = persistedExerciseIds.join(',');
  // Σύνοψη για τον διάλογο λήξης — υπολογίζεται μόνο όσο είναι ανοιχτός.
  const workoutPRs = useLiveQuery(() => {
    if (!confirmEnd) return Promise.resolve<PersonalRecord[]>([]);
    const ids = new Set(exerciseIdsKey.split(',').filter(Boolean));
    return db.personal_records
      .where('user_id')
      .equals(getCurrentUserId())
      .filter((p) => p.deleted_at == null && p.exercise_id != null && ids.has(p.exercise_id))
      .toArray();
  },
    [confirmEnd, workout.id, exerciseIdsKey],
    [] as PersonalRecord[],
  );
  // Ρεκόρ ΣΥΝΕΔΡΙΑΣ (σύνολο άσκησης στην προπόνηση): προεπισκόπηση μόνο στο
  // διάλογο λήξης — μέσα στην προπόνηση γιορτάζονται ΜΟΝΟ τα set-level.
  const sessionPreview = useLiveQuery(
    () => (confirmEnd ? queries.previewSessionPRs(workout.id) : Promise.resolve<PersonalRecord[]>([])),
    [confirmEnd, workout.id, exerciseIdsKey, sets.length],
    [] as PersonalRecord[],
  );
  const summary = useMemo(
    () => summarizeWorkout(sets, workoutPRs, workout.id),
    [sets, workoutPRs, workout.id],
  );
  const withRecord = new Set([...summary.withRecord, ...subjectsWithRecord(sessionPreview)]);

  const ready = setsQuery !== undefined && persistedQuery !== undefined && exercisesQuery !== undefined;
  // Βλ. isEmptyDraftWorkout σχόλιο — άδειο draft απορρίπτεται, δεν «τελειώνει».
  const isEmpty = ready ? isEmptyDraftWorkout(isSetLogged, sets.length) : false;

  const finish = async () => {
    if (!ready) return;
    setConfirmEnd(false);
    // Χειροκίνητο χρονόμετρο: αν ο χρήστης το μέτρησε, ΑΥΤΟ είναι η διάρκεια
    // (τίμια — μόνο ο χρόνος που όντως μετρούσε)· αλλιώς πέφτει σε wall-clock.
    const manual = readStopwatchSeconds(workout.id);
    await queries.endWorkout(workout.id, manual > 0 ? manual : undefined);
    clearStopwatch(workout.id);
    clearPendingIds(workout.id);
    stopRest();
    afterOverlayCloses(() => navigate(`/history/${workout.id}`, { replace: true }));
  };

  const discard = async () => {
    if (!ready) return;
    setConfirmDiscard(false);
    await queries.softDeleteWorkout(workout.id);
    clearStopwatch(workout.id);
    clearPendingIds(workout.id);
    stopRest();
    afterOverlayCloses(() => navigate('/calendar', { replace: true }));
  };

  return (
    <div className="flex h-full flex-col bg-background safe-top">
      {/* Βάθος αντί για γραμμή: bg-card πάνω στο bg-background του γονιού — η
          κεφαλίδα «ανεβαίνει», με μια hairline από κάτω για να κόβεται καθαρά
          από το scroll content. */}
      <header className="border-b border-border/60 bg-card px-4 py-3">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2 md:max-w-3xl lg:max-w-4xl">
        {/* Ο χρόνος είναι ένα μικρό, μουντό detail δίπλα στον τίτλο, ΟΧΙ κυρίαρχο ρολόι
            (owner feedback). Στα πολύ στενά ο τίτλος μένει μόνο για screen readers. */}
        <div className="flex min-w-0 items-center gap-2">
          {onMinimize && (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 h-9 w-9 shrink-0 p-0 text-muted-foreground tap:w-11"
              aria-label={t('workout.minimize')}
              title={t('workout.minimize')}
              onClick={onMinimize}
            >
              <ChevronDown className="h-5 w-5" />
            </Button>
          )}
          <h1 className="truncate text-xs font-normal uppercase tracking-wider text-muted-foreground max-[429px]:sr-only">
            {t('workout.active')}
          </h1>
          <SessionTimer workoutId={workout.id} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-9 w-9 p-0 text-muted-foreground hover:text-destructive tap:w-11"
            aria-label={t('workout.discard')}
            title={t('workout.discard')}
            loading={!ready}
            onClick={() => setConfirmDiscard(true)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
          {/* Στα 360px το «Αποθήκευση προπόνησης» (221px) έσπρωχνε το χρονόμετρο
              πάνω στον κάδο. Ορατό κείμενο κοντό σε στενές οθόνες· το όνομα
              (aria-label) μένει ολόκληρο και περιέχει το ορατό (WCAG 2.5.3). */}
          <Button
            size="sm"
            loading={!ready}
            onClick={() => setConfirmEnd(true)}
            aria-label={t('workout.saveWorkout')}
          >
            <Save className="h-4 w-4" />
            <span className="hidden min-[400px]:inline">{t('workout.saveWorkout')}</span>
            <span className="min-[400px]:hidden">{t('workout.saveShort')}</span>
          </Button>
        </div>
        </div>
      </header>

      <div
        className="mx-auto w-full max-w-md flex-1 overflow-y-auto px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:max-w-3xl lg:max-w-4xl"
        style={keyboardInsetPx > 0 ? { paddingBottom: `calc(${keyboardInsetPx}px + 1.5rem)` } : undefined}
      >
        <div className="mb-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={workoutType}
              onChange={(e) => {
                workoutTypeDirty.current = true;
                setWorkoutType(e.target.value);
              }}
              onBlur={onWorkoutTypeBlur}
              placeholder={t('workout.typePlaceholder')}
              className="min-w-40 flex-[99_1_10rem]"
            />
            <Input
              type="date"
              value={workoutDay}
              max={today}
              aria-label={t('workout.sessionDate')}
              onChange={(e) => {
                if (e.target.value && e.target.value <= today) {
                  void setWorkoutDate(workout.id, e.target.value);
                }
              }}
              className="w-40 grow sm:grow-0"
            />
          </div>
          {isSetLogged && (
            <Input
              value={workoutNotes}
              onChange={(e) => {
                workoutNotesDirty.current = true;
                setWorkoutNotes(e.target.value);
              }}
              onBlur={onWorkoutNotesBlur}
              placeholder={t('workout.notesPlaceholder')}
              aria-label={t('workout.notes')}
            />
          )}
        </div>

        {isSetLogged ? (
          <>
            {chain && (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-md border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-primary">
                  <Link2 className="h-3.5 w-3.5" aria-hidden />
                  {t('workout.chain.activeBanner', { type: t(`setType.${chain.type}`) })}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs tap:min-h-11"
                  onClick={() => setChain(null)}
                >
                  {t('workout.chain.end')}
                </Button>
              </div>
            )}

            {!ready ? (
              <div className="space-y-3" role="status" aria-label={t('common.loading')}>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-24 animate-pulse rounded-xl bg-card" aria-hidden />
                ))}
              </div>
            ) : orderedIds.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                {t('workout.noExercises')}
              </p>
            ) : (
              <div className="space-y-3">
                {orderedIds.map((id) => {
                  const ex = exerciseById.get(id);
                  if (!ex) return null;
                  const exSets = setsByExercise.get(id) ?? [];
                  const latestExSet = exSets[exSets.length - 1];
                  const weightedDefault =
                    latestExSet != null ? latestExSet.weight_kg != null : !ex.is_bodyweight;
                  const weighted = weightedById[id] ?? weightedDefault;
                  return (
                    <ExerciseCard
                      key={id}
                      exercise={ex}
                      workoutId={workout.id}
                      sets={exSets}
                      bodyweightKg={bodyweightKg}
                      weighted={weighted}
                      onWeightedChange={(next) =>
                        setWeightedById((cur) => ({ ...cur, [id]: next }))
                      }
                      chain={chain}
                      onChainChange={setChain}
                      target={planByExerciseId.get(id) ?? null}
                      // Οι ασκήσεις του πλάνου ξεκινούν κλειστές: αλλιώς ένα
                      // πρόγραμμα 10 ασκήσεων άνοιγε 10 φόρμες μαζί.
                      startCollapsed={
                        exSets.length === 0 &&
                        (planByExerciseId.has(id) || seededIds.current.has(id))
                      }
                      onNeedBodyweight={() => setBodyweightOpen(true)}
                      onRemove={() => onRemoveEmptyExercise(id)}
                      onMoveSet={setMovingSet}
                    />
                  );
                })}
              </div>
            )}

            <div className="mt-4 flex gap-2">
              <Button
                variant="outline"
                className="min-w-0 flex-1 px-3"
                onClick={() => setSheetOpen(true)}
              >
                <Plus className="h-4 w-4" />
                {t('workout.addExercise')}
              </Button>
              <Button
                variant="outline"
                className="min-w-11 shrink-0 px-3"
                onClick={() => setPasteOpen(true)}
                aria-label={t('workout.pasteNotes')}
                title={t('workout.pasteNotes')}
              >
                <ClipboardPaste className="h-4 w-4" />
                <span className="hidden sm:inline">{t('workout.pasteNotes')}</span>
              </Button>
              <Button
                variant="outline"
                className="min-w-11 shrink-0 px-3"
                aria-label={t('plate.target')}
                onClick={() => setPlateOpen(true)}
              >
                <Weight className="h-4 w-4" />
              </Button>
              {isRestTimerEnabled(settings) && (
              <Button
                variant="outline"
                className="min-w-11 shrink-0 px-3"
                aria-label={t('workout.rest.manual')}
                title={t('workout.rest.manual')}
                onClick={() => startRest(settings?.default_rest_timer_seconds ?? 180)}
              >
                <Timer className="h-4 w-4" />
              </Button>
              )}
            </div>
          </>
        ) : (
          <ActivityLogForm workout={workout} />
        )}
      </div>

      {isSetLogged && isRestTimerEnabled(settings) && <RestTimerBar />}

      {isSetLogged && (
        <AddExerciseSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          onPick={onAddExercise}
          excludeIds={orderedIds}
        />
      )}

      {isSetLogged && (
        <AddExerciseSheet
          open={movingSet != null}
          onClose={() => setMovingSet(null)}
          title={t('workout.moveSetTitle')}
          onPick={(exercise) => {
            if (movingSet) void queries.moveSetToExercise(movingSet, exercise.id);
          }}
        />
      )}

      {isSetLogged && (
        <QuickPasteWorkoutSheet
          open={pasteOpen}
          onClose={() => setPasteOpen(false)}
          workoutId={workout.id}
        />
      )}

      {isSetLogged && (
        <BottomSheet open={plateOpen} onClose={() => setPlateOpen(false)} title={t('plate.target')}>
          <div className="px-4 pb-4">
            <PlateCalculator />
          </div>
        </BottomSheet>
      )}

      <BottomSheet
        open={bodyweightOpen}
        onClose={() => setBodyweightOpen(false)}
        title={t('workout.bodyweightTitle')}
      >
        <div className="space-y-3 px-4 pb-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('workout.bodyweightHint')}
          </p>
          <Field label={`${t('body.weight')} (${unit})`}>
            <Input
              type="number"
              inputMode="decimal"
              value={bodyweightInput}
              onChange={(e) => setBodyweightInput(e.target.value)}
              className="font-mono tabular-nums"
            />
          </Field>
          <Button className="w-full" onClick={onSaveBodyweight}>
            {t('common.save')}
          </Button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={confirmEnd}
        title={isEmpty ? t('workout.emptySaveTitle') : t('workout.endConfirmTitle')}
        description={
          <>
            {isEmpty ? t('workout.emptySaveDesc') : t('workout.endConfirmDesc')}
            {!isEmpty && summary.sets > 0 && (
              <span className="mt-2 block font-mono text-xs tabular-nums text-foreground" data-testid="end-summary">
                {[
                  t('workout.summary.exercises', { count: summary.exercises }),
                  t('workout.summary.sets', { count: summary.sets }),
                  formatWeight(summary.volumeKg, unit, { granularity: 'computed' }),
                ].join(' · ')}
                {withRecord.size > 0 && (
                  <span className="mt-1 block text-gold-strong">
                    🏆 {t('workout.summary.records', { count: withRecord.size })}
                  </span>
                )}
              </span>
            )}
            {pending.length > 0 && (
              <span className="mt-2 block text-xs text-muted-foreground">
                {t('workout.pendingWarning', { count: pending.length })}
              </span>
            )}
          </>
        }
        confirmLabel={isEmpty ? t('workout.saveEmpty') : t('workout.saveWorkout')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void finish()}
        onCancel={() => setConfirmEnd(false)}
      >
        {/* Οι δραστηριότητες χωρίς σετ το ρωτούν ήδη στη φόρμα τους. */}
        {isSetLogged && !isEmpty && (
          <FieldGroup label={t('workout.feel')}>
            <FeelPicker
              value={workout.feel}
              onChange={(feel) => void updateWorkoutMeta(workout.id, { feel })}
            />
          </FieldGroup>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDiscard}
        title={t('workout.discardAnyConfirmTitle')}
        description={t('workout.discardAnyConfirmDesc')}
        confirmLabel={t('workout.discard')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => void discard()}
        onCancel={() => setConfirmDiscard(false)}
      />
    </div>
  );
}
