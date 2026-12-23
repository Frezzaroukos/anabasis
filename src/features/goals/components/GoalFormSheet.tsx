import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus } from 'lucide-react';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, Input } from '@/components/ui/input';
import { createGoal, updateGoal, getSkillStepStats, METRIC_UNIT, MILESTONE_METRICS } from '@/lib/db/goals';
import { createTracker, listTrackers } from '@/lib/db/trackers';
import { listAllExercises, listSkills, createExercise } from '@/lib/db/queries';
import {
  BUILTIN_GOAL_METRICS,
  BUILTIN_GOAL_PERIODS,
  BUILTIN_PERIOD_ANCHORS,
} from '@/lib/db/types';
import { searchExercises } from '@/features/exercises/pickExercises';
import { inferExerciseDefaults } from '@/lib/domain/exerciseDefaults';
import { findByName } from '@/lib/domain/exerciseNames';
import type { Goal, GoalLoadMode, GoalMetric, GoalPeriod, GoalPeriodAnchor } from '@/lib/db/types';
import { useAppSettings } from '@/hooks/useAppSettings';
import { toDisplayWeight, weightFromField } from '@/lib/units';
import { goalTitle } from '../goalTitle';
import { cn } from '@/lib/utils';

/**
 * Μετρικές που μπορούν να στοχεύσουν συγκεκριμένη άσκηση: τα σετ (όγκος/σετ/
 * επαναλήψεις) ΚΑΙ οι προπονήσεις («κάνε bench 2×/εβδομάδα»). Απόσταση/διάρκεια
 * δεν δένουν με άσκηση.
 */
const EXERCISE_SCOPED: GoalMetric[] = ['sessions', 'volume_kg', 'sets', 'reps'];

const LOAD_MODES: readonly GoalLoadMode[] = ['added', 'total'];

/** Προτεινόμενο ποσό όπου έχει νόημα· τα κιλά και τις επαναλήψεις τα ξέρει μόνο ο χρήστης. */
const SUGGESTED_TARGET: Partial<Record<GoalMetric, string>> = { sessions: '4', strength: '5' };

/**
 * Σύνθεση στόχου από τους τέσσερις άξονες.
 *
 * Η φόρμα δείχνει ΖΩΝΤΑΝΑ τον τίτλο που θα προκύψει («4 προπονήσεις /
 * εβδομάδα»), γιατί τέσσερα ανεξάρτητα πεδία είναι εύκολο να συνδυαστούν σε
 * κάτι που δεν εννοούσες. Το να το διαβάζεις σε φυσική γλώσσα πριν σώσεις
 * είναι ο έλεγχος.
 */
export function GoalFormSheet({
  open,
  onClose,
  goal,
}: {
  open: boolean;
  onClose: () => void;
  goal: Goal | null;
}) {
  const { t } = useTranslation();
  const settings = useAppSettings();
  // Μονάδα εμφάνισης/εισαγωγής βάρους. Το storage είναι ΠΑΝΤΑ kg· τη μετατροπή
  // την κάνουν τα parseWeightToKg / toDisplayWeight στο boundary.
  const weightUnit = settings?.weight_unit ?? 'kg';
  const exercises = useLiveQuery(() => listAllExercises(), [], []);
  const skills = useLiveQuery(() => listSkills(), [], []);
  const trackers = useLiveQuery(() => listTrackers(), [], []);

  const [metric, setMetric] = useState<GoalMetric>('sessions');
  const [period, setPeriod] = useState<GoalPeriod>('week');
  const [anchor, setAnchor] = useState<GoalPeriodAnchor>('calendar');
  const [target, setTarget] = useState('');
  const [targetWeight, setTargetWeight] = useState('');
  const [targetReps, setTargetReps] = useState('');
  const [loadMode, setLoadMode] = useState<GoalLoadMode>('added');
  const [skillId, setSkillId] = useState<string | null>(null);
  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [exerciseQuery, setExerciseQuery] = useState('');
  const [trackerId, setTrackerId] = useState<string | null>(null);
  const [trackerQuery, setTrackerQuery] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const busyRef = useRef(false);

  const startingTarget = (m: GoalMetric): string => {
    if (!goal || goal.metric !== m) return SUGGESTED_TARGET[m] ?? '';
    // Τα βάρη είναι αποθηκευμένα σε kg· εδώ γράφονται στη μονάδα του χρήστη.
    const isWeight = m === 'top_weight' || m === 'volume_kg';
    return String(isWeight ? toDisplayWeight(goal.target, weightUnit) : goal.target);
  };

  useEffect(() => {
    if (!open) return;
    const m = goal?.metric ?? 'sessions';
    setMetric(m);
    setPeriod(goal?.period ?? 'week');
    setAnchor(goal?.period_anchor ?? 'calendar');
    setTarget(startingTarget(m));
    setTargetWeight(
      goal?.target_weight != null ? String(toDisplayWeight(goal.target_weight, weightUnit)) : '',
    );
    setTargetReps(goal?.target_reps != null ? String(goal.target_reps) : '');
    setLoadMode(goal?.load_mode ?? 'added');
    setSkillId(goal?.skill_id ?? null);
    setExerciseId(goal?.exercise_id ?? null);
    setExerciseQuery('');
    setTrackerId(goal?.custom_tracker_id ?? null);
    setTrackerQuery('');
    setLabel(goal?.label ?? '');
    // ΣΗΜΕΙΩΣΗ: ΔΕΝ εξαρτάται από το weightUnit. Τα settings υδροδοτούνται στο
    // boot πριν ανοίξει η φόρμα (BootContext gate), άρα το weightUnit είναι ήδη
    // σωστό εδώ. Αν το βάζαμε στα deps, μια καθυστερημένη φόρτωση θα ξανάτρεχε
    // το reset και θα έσβηνε ό,τι είχε πληκτρολογήσει ο χρήστης.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, goal]);

  /** Το ποσό ανήκει στο μέτρο του: οι «4 προπονήσεις» δεν γίνονται «4 kg». */
  const pickMetric = (next: GoalMetric) => {
    if (next === metric) return;
    setMetric(next);
    setTarget(startingTarget(next));
    if (next === 'strength') {
      setPeriod('all');
      setTargetReps((v) => v || '5');
    } else if (metric === 'strength') {
      setPeriod(goal?.period ?? 'week');
    }
  };

  const isMilestone = MILESTONE_METRICS.includes(metric);
  const isSkillGoal = metric === 'skill_steps';
  const isWeightTarget = metric === 'top_weight';
  const isVolume = metric === 'volume_kg';
  const isCustom = metric === 'custom';
  const isStrength = metric === 'strength';
  // Το target αποθηκεύεται σε kg και εισάγεται/εμφανίζεται στη μονάδα του χρήστη:
  // τόσο ο μεμονωμένος «στόχος φορτίου» όσο και ο στόχος όγκου (volume_kg).
  const targetIsWeight = isWeightTarget || isVolume;
  const countMetric = ['sessions', 'sets', 'reps', 'skill_steps', 'strength'].includes(metric);
  const metricUnit = METRIC_UNIT[metric];
  // Ο στόχος φορτίου δένει κι αυτός με συγκεκριμένη άσκηση (ποιανής το φορτίο).
  const exerciseScoped = EXERCISE_SCOPED.includes(metric) || isWeightTarget || isStrength;

  // Καθάρισμα άσχετων αξόνων ανά μετρική: skill μόνο σε skill goal, exercise
  // μόνο όπου δένει, άθλημα μόνο σε μετρικές παραθύρου.
  useEffect(() => {
    if (!exerciseScoped) setExerciseId(null);
    if (!isSkillGoal) setSkillId(null);
    if (!isCustom) setTrackerId(null);
  }, [metric, exerciseScoped, isSkillGoal, isMilestone, isCustom]);

  const selectedExercise = exercises.find((e) => e.id === exerciseId) ?? null;
  // Σε άσκηση σωματικού βάρους τα «70 kg» σημαίνουν δύο πράγματα: στη ζώνη ή μαζί με το σώμα.
  const asksLoadMode = (isStrength || isWeightTarget) && !!selectedExercise?.is_bodyweight;
  const storedLoadMode = asksLoadMode ? loadMode : null;
  const exerciseMatches = searchExercises(
    exercises.filter((e) => !e.is_archived),
    exerciseQuery,
  ).slice(0, 8);
  const exerciseExact = findByName(exercises, exerciseQuery) !== undefined;
  // «Άσκηση που θα κάνεις»: αν δεν υπάρχει με αυτό το όνομα, φτιάξ' την επί τόπου
  // (μπαίνει μόνιμα στη βιβλιοθήκη) και διάλεξέ την — ίδιο pattern με trackers/logger.
  const createExerciseNow = async (name: string) => {
    const ex = await createExercise(inferExerciseDefaults(name));
    setExerciseId(ex.id);
    setExerciseQuery('');
  };
  const selectedSkill = skills.find((s) => s.id === skillId) ?? null;
  const selectedTracker = trackers.find((tr) => tr.id === trackerId) ?? null;
  const trackerMatches = trackers.filter((tr) =>
    tr.name.toLowerCase().includes(trackerQuery.trim().toLowerCase()),
  );
  const trackerExact = trackers.some(
    (tr) => tr.name.toLowerCase() === trackerQuery.trim().toLowerCase(),
  );

  // Διάλεξες skill → ο στόχος προτείνεται στα συνολικά του σκαλιά (κατάκτηση).
  const pickSkill = async (id: string) => {
    setSkillId(id);
    const stats = await getSkillStepStats(id);
    if (stats.total > 0) setTarget(String(stats.total));
  };
  // «Φτιάξ' το επί τόπου»: αν δεν υπάρχει tracker με αυτό το όνομα, δημιουργείται
  // (μένει μόνιμα, επαναχρησιμοποιήσιμο σε άλλους στόχους) και επιλέγεται.
  const createTrackerNow = async (name: string) => {
    const tr = await createTracker(name);
    setTrackerId(tr.id);
    setTrackerQuery('');
  };

  const targetNum = Number(target);
  const targetWeightNum = Number(targetWeight);
  const targetRepsNum = Number(targetReps);
  // Το βάρος γράφεται στη μονάδα του χρήστη και αποθηκεύεται πάντα σε kg.
  const targetStored = targetIsWeight ? weightFromField(targetNum, weightUnit, goal?.target) : targetNum;
  const targetWeightKg = isStrength
    ? weightFromField(targetWeightNum, weightUnit, goal?.target_weight)
    : null;
  const amountGiven = targetNum > 0 && (!isStrength || (targetWeightNum > 0 && targetRepsNum > 0));
  // Ό,τι λείπει γράφεται πάνω από το κουμπί: ένα γκρι «Αποθήκευση» δεν εξηγεί τον εαυτό του.
  const missing =
    isSkillGoal && !skillId
      ? 'skill'
      : isCustom && !trackerId
        ? 'tracker'
        : (isWeightTarget || isStrength) && !exerciseId
          ? 'exercise'
          : amountGiven
            ? null
            : 'amount';

  const preview = goalTitle(
    t,
    {
      metric,
      target: targetStored,
      period,
      activity_key: null,
      exercise_id: exerciseId,
      target_weight: targetWeightKg,
      target_reps: targetRepsNum || null,
      load_mode: storedLoadMode,
    },
    {
      activity: null,
      exercise: exerciseId ? (exercises.find((e) => e.id === exerciseId)?.name ?? null) : null,
      skill: selectedSkill?.name ?? null,
      custom: selectedTracker?.name ?? null,
      weightUnit,
    },
  );

  const save = async () => {
    if (missing || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSaveError(false);
    const payload = {
      metric,
      target: targetStored,
      period,
      period_anchor: period === 'day' ? 'calendar' : anchor,
      activity_key: null,
      exercise_id: isSkillGoal || isCustom ? null : exerciseId,
      skill_id: isSkillGoal ? skillId : null,
      custom_tracker_id: isCustom ? trackerId : null,
      target_weight: targetWeightKg,
      target_reps: isStrength ? targetRepsNum : null,
      load_mode: storedLoadMode,
      label: label.trim() || null,
    };
    try {
      if (goal) await updateGoal(goal.id, payload);
      else await createGoal(payload);
      onClose();
    } catch {
      setSaveError(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const periodChoice = (
    <Choice
      label={t('goals.periodLabel')}
      value={period}
      options={BUILTIN_GOAL_PERIODS}
      text={(p) => t(`goals.period.${p}`)}
      onChange={setPeriod}
    />
  );
  // «Αυτή η εβδομάδα» μηδενίζει κάθε Δευτέρα· οι «τελευταίες 7 μέρες» ποτέ.
  const anchorChoice = period !== 'day' && period !== 'all' && (
    <Choice
      label={t('goals.anchorLabel')}
      value={anchor}
      options={BUILTIN_PERIOD_ANCHORS}
      text={(a) => t(`goals.anchor.${a}.${period}`)}
      onChange={setAnchor}
      hint={t(`goals.anchorHint.${anchor}.${period}`)}
    />
  );
  const exercisePicker =
    exerciseScoped &&
    (selectedExercise ? (
      <Picked
        label={t('goals.exerciseLabel')}
        name={selectedExercise.name}
        clearLabel={isWeightTarget || isStrength ? t('common.change') : t('goals.all')}
        onClear={() => {
          setExerciseId(null);
          setExerciseQuery('');
        }}
      />
    ) : (
      <SearchOrCreate
        label={t('goals.exerciseLabel')}
        query={exerciseQuery}
        onQuery={setExerciseQuery}
        placeholder={t('workout.searchExercises')}
        matches={exerciseMatches}
        onPick={(id) => {
          setExerciseId(id);
          setExerciseQuery('');
        }}
        createLabel={
          exerciseExact ? null : t('goals.createNewExercise', { name: exerciseQuery.trim() })
        }
        onCreate={() => void createExerciseNow(exerciseQuery)}
        hint={isWeightTarget || isStrength ? undefined : t('goals.exerciseAllHint')}
      />
    ));
  const loadModeChoice = asksLoadMode && (
    <Choice
      label={t('goals.loadModeLabel')}
      value={loadMode}
      options={LOAD_MODES}
      text={(mode) => t(`goals.loadMode.${mode}`)}
      onChange={setLoadMode}
      hint={t(`goals.loadModeHint.${loadMode}`)}
    />
  );
  const targetField = (fieldLabel: string) => (
    <NumberField
      label={fieldLabel}
      value={target}
      onChange={setTarget}
      whole={countMetric}
      className="w-40 max-w-full"
    />
  );

  return (
    <BottomSheet open={open} onClose={onClose} title={goal ? t('goals.edit') : t('goals.new')}>
      <div className="space-y-5 px-4 pb-6">
        <Choice
          label={t('goals.metricLabel')}
          value={metric}
          options={BUILTIN_GOAL_METRICS}
          text={(m) => t(`goals.metric.${m}`)}
          onChange={pickMetric}
        />

        {isCustom ? (
          // Δικός σου μετρητής: τον διαλέγεις ή τον φτιάχνεις επί τόπου και μένει
          // μόνιμα. Την πρόοδο την ανεβάζεις με +/− στη λίστα στόχων.
          <>
            {selectedTracker ? (
              <Picked
                label={t('goals.trackerLabel')}
                name={selectedTracker.name}
                clearLabel={t('common.change')}
                onClear={() => setTrackerId(null)}
              />
            ) : (
              <SearchOrCreate
                label={t('goals.trackerLabel')}
                query={trackerQuery}
                onQuery={setTrackerQuery}
                placeholder={t('goals.customNamePlaceholder')}
                matches={trackerMatches}
                onPick={(id) => {
                  setTrackerId(id);
                  setTrackerQuery('');
                }}
                createLabel={
                  trackerExact ? null : t('goals.createTracker', { name: trackerQuery.trim() })
                }
                onCreate={() => void createTrackerNow(trackerQuery)}
              />
            )}
            {targetField(t('goals.customTargetLabel'))}
            {periodChoice}
          </>
        ) : isStrength ? (
          <>
            {exercisePicker}
            {loadModeChoice}
            <div className="grid grid-cols-3 gap-2">
              <NumberField label={t('goals.setsLabel')} value={target} onChange={setTarget} whole />
              <NumberField
                label={t('goals.repsLabel')}
                value={targetReps}
                onChange={setTargetReps}
                whole
              />
              <NumberField
                label={t('goals.weightLabel', { unit: weightUnit })}
                value={targetWeight}
                onChange={setTargetWeight}
              />
            </div>
            {periodChoice}
            {anchorChoice}
            <p className="text-xs leading-snug text-muted-foreground">{t('goals.strengthHint')}</p>
          </>
        ) : isWeightTarget ? (
          <>
            {exercisePicker}
            {loadModeChoice}
            {targetField(t('goals.loadTargetLabel', { unit: weightUnit }))}
          </>
        ) : isSkillGoal ? (
          // Skill και πόσα σκαλιά (προτείνεται το σύνολο). Η κατάκτηση δεν έχει προθεσμία.
          <>
            {selectedSkill ? (
              <Picked
                label={t('goals.skillLabel')}
                name={selectedSkill.name}
                clearLabel={t('common.change')}
                onClear={() => setSkillId(null)}
              />
            ) : (
              <FieldGroup label={t('goals.skillLabel')}>
                <OptionList>
                  {skills.map((s) => (
                    <OptionRow key={s.id} onClick={() => void pickSkill(s.id)}>
                      {s.name}
                    </OptionRow>
                  ))}
                  {skills.length === 0 && (
                    <li className="px-3 py-2 text-sm text-muted-foreground">{t('goals.noSkills')}</li>
                  )}
                </OptionList>
              </FieldGroup>
            )}
            {targetField(t('goals.stepsTargetLabel'))}
          </>
        ) : (
          <>
            {targetField(
              `${t('goals.targetLabel')}${isVolume ? ` (${weightUnit})` : metricUnit ? ` (${metricUnit})` : ''}`,
            )}
            {periodChoice}
            {anchorChoice}
            {exercisePicker}
          </>
        )}

        <Field label={t('goals.nameLabel')}>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={missing ? undefined : preview}
          />
        </Field>

        <div className="rounded-lg bg-muted/40 px-3 py-2.5">
          {missing ? (
            <p className="text-sm text-muted-foreground">{t(`goals.missing.${missing}`)}</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{t('goals.preview')}</p>
              <p className="mt-1 text-sm font-medium">{label.trim() || preview}</p>
            </>
          )}
        </div>

        {saveError && (
          <p className="text-xs text-destructive" role="alert">
            {t('common.saveError')}
          </p>
        )}
        <Button className="w-full" loading={busy} onClick={() => void save()} disabled={missing != null}>
          {t('common.save')}
        </Button>
      </div>
    </BottomSheet>
  );
}

/** Μία επιλογή από λίγες, σε κουμπιά που αλλάζουν γραμμή όπου δεν χωράνε. */
function Choice<T extends string>({
  label,
  value,
  options,
  text,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: readonly T[];
  text: (option: T) => string;
  onChange: (next: T) => void;
  hint?: string;
}) {
  return (
    <FieldGroup label={label}>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onChange(option)}
            className={cn(
              'inline-flex items-center justify-center rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 tap:min-h-11',
              option === value
                ? 'border-primary bg-primary/10 font-medium text-foreground'
                : 'border-border/70 bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            {text(option)}
          </button>
        ))}
      </div>
      {hint && <p className="text-xs leading-snug text-muted-foreground">{hint}</p>}
    </FieldGroup>
  );
}

function NumberField({
  label,
  value,
  onChange,
  whole = false,
  className,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  /** Μετράμε ακέραια πράγματα (σετ, προπονήσεις): πληκτρολόγιο χωρίς υποδιαστολή. */
  whole?: boolean;
  className?: string;
}) {
  return (
    <Field label={label} className={className}>
      <Input
        type="number"
        inputMode={whole ? 'numeric' : 'decimal'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="font-mono tabular-nums"
      />
    </Field>
  );
}

/** Ό,τι διάλεξες, με τρόπο να το αλλάξεις. */
function Picked({
  label,
  name,
  clearLabel,
  onClear,
}: {
  label: string;
  name: string;
  clearLabel: string;
  onClear: () => void;
}) {
  return (
    <FieldGroup label={label}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 break-words rounded-2xl border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium">
          {name}
        </span>
        <Button size="sm" variant="ghost" className="shrink-0" onClick={onClear}>
          {clearLabel}
        </Button>
      </div>
    </FieldGroup>
  );
}

/** Ψάχνεις με όνομα· αν δεν υπάρχει, το φτιάχνεις επί τόπου. */
function SearchOrCreate({
  label,
  query,
  onQuery,
  placeholder,
  matches,
  onPick,
  createLabel,
  onCreate,
  hint,
}: {
  label: string;
  query: string;
  onQuery: (next: string) => void;
  placeholder: string;
  matches: { id: string; name: string }[];
  onPick: (id: string) => void;
  /** null = υπάρχει ήδη κάτι με αυτό ακριβώς το όνομα. */
  createLabel: string | null;
  onCreate: () => void;
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <Field label={label}>
        <Input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={placeholder} />
      </Field>
      {query.trim() !== '' && (
        <OptionList>
          {matches.map((match) => (
            <OptionRow key={match.id} onClick={() => onPick(match.id)}>
              {match.name}
            </OptionRow>
          ))}
          {createLabel && (
            <OptionRow onClick={onCreate} className="font-medium text-primary">
              <Plus className="h-4 w-4 shrink-0" aria-hidden />
              {createLabel}
            </OptionRow>
          )}
        </OptionList>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function OptionList({ children }: { children: React.ReactNode }) {
  return (
    <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-md bg-elevated">
      {children}
    </ul>
  );
}

function OptionRow({
  onClick,
  className,
  children,
}: {
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring tap:min-h-11',
          className,
        )}
      >
        {children}
      </button>
    </li>
  );
}
