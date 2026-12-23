import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus } from 'lucide-react';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createGoal, updateGoal, getSkillStepStats, METRIC_UNIT, MILESTONE_METRICS } from '@/lib/db/goals';
import { createTracker, listTrackers } from '@/lib/db/trackers';
import { listExercises, listSkills, createExercise } from '@/lib/db/queries';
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
import { parseWeightToKg, toDisplayWeight } from '@/lib/units';
import { goalTitle } from '../goalTitle';
import { cn } from '@/lib/utils';

/**
 * Μετρικές που μπορούν να στοχεύσουν συγκεκριμένη άσκηση: τα σετ (όγκος/σετ/
 * επαναλήψεις) ΚΑΙ οι προπονήσεις («κάνε bench 2×/εβδομάδα»). Απόσταση/διάρκεια
 * δεν δένουν με άσκηση.
 */
const EXERCISE_SCOPED: GoalMetric[] = ['sessions', 'volume_kg', 'sets', 'reps'];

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
  const exercises = useLiveQuery(() => listExercises(), [], []);
  const skills = useLiveQuery(() => listSkills(), [], []);
  const trackers = useLiveQuery(() => listTrackers(), [], []);

  const [metric, setMetric] = useState<GoalMetric>('sessions');
  const [period, setPeriod] = useState<GoalPeriod>('week');
  const [anchor, setAnchor] = useState<GoalPeriodAnchor>('calendar');
  const [target, setTarget] = useState('4');
  const [targetWeight, setTargetWeight] = useState('');
  const [targetReps, setTargetReps] = useState('');
  const [loadMode, setLoadMode] = useState<GoalLoadMode>('total');
  const [skillId, setSkillId] = useState<string | null>(null);
  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [exerciseQuery, setExerciseQuery] = useState('');
  const [trackerId, setTrackerId] = useState<string | null>(null);
  const [trackerQuery, setTrackerQuery] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const m = goal?.metric ?? 'sessions';
    setMetric(m);
    setPeriod(goal?.period ?? 'week');
    setAnchor(goal?.period_anchor ?? 'calendar');
    // Για στόχους βάρους (target_weight ΚΑΙ volume_kg) το αποθηκευμένο target
    // είναι kg → δείχνεται στη μονάδα του χρήστη· για όλα τα άλλα μέτρα μένει
    // ως έχει (αριθμός/απόσταση/χρόνος).
    const weightTargeted = m === 'top_weight' || m === 'volume_kg';
    if (weightTargeted && goal?.target != null) {
      setTarget(String(toDisplayWeight(goal.target, weightUnit)));
    } else {
      setTarget(String(goal?.target ?? 4));
    }
    setTargetWeight(
      goal?.target_weight != null ? String(toDisplayWeight(goal.target_weight, weightUnit)) : '',
    );
    setTargetReps(goal?.target_reps != null ? String(goal.target_reps) : '');
    setLoadMode(goal?.load_mode ?? 'total');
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

  useEffect(() => {
    if (metric === 'strength' && !goal) {
      setPeriod('all');
      setTarget((v) => (v === '4' ? '5' : v));
      setTargetReps((v) => v || '5');
    }
  }, [goal, metric]);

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
  const exerciseMatches = searchExercises(exercises, exerciseQuery).slice(0, 8);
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

  const targetNum = Number(target.replace(',', '.'));
  const targetWeightNum = Number(targetWeight.replace(',', '.'));
  const targetRepsNum = Number(targetReps.replace(',', '.'));
  const valid =
    Number.isFinite(targetNum) &&
    targetNum > 0 &&
    (!isSkillGoal || skillId != null) &&
    (!isWeightTarget || exerciseId != null) &&
    (!isCustom || trackerId != null) &&
    (!isStrength ||
      (exerciseId != null && targetWeightNum > 0 && targetRepsNum > 0));

  const preview = goalTitle(
    t,
    {
      metric,
      target: valid ? (targetIsWeight ? parseWeightToKg(targetNum, weightUnit) : targetNum) : 0,
      period,
      activity_key: null,
      exercise_id: exerciseId,
      target_weight: isStrength ? parseWeightToKg(targetWeightNum, weightUnit) : null,
      target_reps: targetRepsNum || null,
      load_mode: loadMode,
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
    if (!valid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSaveError(false);
    // Το βάρος εισάγεται στη μονάδα του χρήστη → αποθηκεύεται ΠΑΝΤΑ σε kg.
    const payload = {
      metric,
      target: targetIsWeight ? parseWeightToKg(targetNum, weightUnit) : targetNum,
      period,
      period_anchor: period === 'day' ? 'calendar' : anchor,
      activity_key: null,
      exercise_id: isSkillGoal || isCustom ? null : exerciseId,
      skill_id: isSkillGoal ? skillId : null,
      custom_tracker_id: isCustom ? trackerId : null,
      target_weight: isStrength ? parseWeightToKg(targetWeightNum, weightUnit) : null,
      target_reps: isStrength ? targetRepsNum : null,
      load_mode: isStrength ? loadMode : null,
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

  const chip = (active: boolean) =>
    cn(
      'inline-flex items-center justify-center rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 tap:min-h-11',
      active
        ? 'border-primary bg-primary/10 font-medium text-foreground'
        : 'border-border/70 text-muted-foreground hover:text-foreground',
    );

  return (
    <BottomSheet open={open} onClose={onClose} title={goal ? t('goals.edit') : t('goals.new')}>
      <div className="space-y-5 px-4 pb-6">
        <Field label={t('goals.metricLabel')}>
          <div className="flex flex-wrap gap-2">
            {BUILTIN_GOAL_METRICS.map((m) => (
              <button key={m} type="button" onClick={() => setMetric(m)} className={chip(metric === m)}>
                {t(`goals.metric.${m}`)}
              </button>
            ))}
          </div>
        </Field>

        {isCustom ? (
          // Δικός σου μετρητής: διάλεξε/φτιάξε tracker (μένει μόνιμα) + στόχο
          // + περίοδο. Το progress το ανεβάζεις με +/− στη λίστα στόχων.
          <>
            <Field label={t('goals.trackerLabel')}>
              {selectedTracker ? (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-full border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium">
                    {selectedTracker.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTrackerId(null)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Input
                    value={trackerQuery}
                    onChange={(e) => setTrackerQuery(e.target.value)}
                    placeholder={t('goals.customNamePlaceholder')}
                    className="h-10"
                  />
                  {trackerQuery.trim() !== '' && (
                    <ul className="max-h-40 divide-y divide-border/60 overflow-y-auto rounded-md bg-elevated">
                      {trackerMatches.map((tr) => (
                        <li key={tr.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setTrackerId(tr.id);
                              setTrackerQuery('');
                            }}
                            className="w-full px-3 py-2 text-left text-sm transition-colors hover:bg-accent"
                          >
                            {tr.name}
                          </button>
                        </li>
                      ))}
                      {!trackerExact && (
                        <li>
                          <button
                            type="button"
                            onClick={() => void createTrackerNow(trackerQuery)}
                            className="w-full px-3 py-2 text-left text-sm text-primary transition-colors hover:bg-accent"
                          >
                            {t('goals.createTracker', { name: trackerQuery.trim() })}
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}
            </Field>
            <div className="flex gap-3">
              <Field label={t('goals.customTargetLabel')} className="w-28">
                <Input
                  inputMode={countMetric ? 'numeric' : 'decimal'}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="h-10 font-mono tabular-nums"
                />
              </Field>
              <Field label={t('goals.periodLabel')} className="flex-1">
                <div className="flex flex-wrap gap-2">
                  {BUILTIN_GOAL_PERIODS.map((p) => (
                    <button key={p} type="button" onClick={() => setPeriod(p)} className={chip(period === p)}>
                      {t(`goals.period.${p}`)}
                    </button>
                  ))}
                </div>
              </Field>
            </div>
          </>
        ) : isStrength ? (
          <>
            <Field label={t('goals.loadModeLabel')}>
              <div className="flex flex-wrap gap-2">
                {(['total', 'added'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLoadMode(mode)}
                    className={chip(loadMode === mode)}
                  >
                    {t(`goals.loadMode.${mode}`)}
                  </button>
                ))}
              </div>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Field label={t('goals.setsLabel')} className="w-24">
                <Input
                  inputMode="numeric"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="h-10 font-mono tabular-nums"
                />
              </Field>
              <Field label={t('goals.repsLabel')} className="w-24">
                <Input
                  inputMode="numeric"
                  value={targetReps}
                  onChange={(e) => setTargetReps(e.target.value)}
                  className="h-10 font-mono tabular-nums"
                />
              </Field>
              <Field label={t('goals.weightLabel', { unit: weightUnit })} className="w-32">
                <Input
                  inputMode="decimal"
                  value={targetWeight}
                  onChange={(e) => setTargetWeight(e.target.value)}
                  className="h-10 font-mono tabular-nums"
                />
              </Field>
            </div>
            <Field label={t('goals.periodLabel')}>
              <div className="flex flex-wrap gap-2">
                {BUILTIN_GOAL_PERIODS.map((p) => (
                  <button key={p} type="button" onClick={() => setPeriod(p)} className={chip(period === p)}>
                    {t(`goals.period.${p}`)}
                  </button>
                ))}
              </div>
            </Field>
            {period !== 'all' && period !== 'day' && (
              <Field label={t('goals.anchorLabel')}>
                <div className="flex gap-2">
                  {BUILTIN_PERIOD_ANCHORS.map((a) => (
                    <button key={a} type="button" onClick={() => setAnchor(a)} className={chip(anchor === a)}>
                      {t(`goals.anchor.${a}`)}
                    </button>
                  ))}
                </div>
              </Field>
            )}
            <p className="text-xs leading-snug text-muted-foreground">{t('goals.strengthHint')}</p>
          </>
        ) : isWeightTarget ? (
          // Στόχος φορτίου («70kg weighted pull-up»): διάλεξε άσκηση (παρακάτω)
          // + βάρος-στόχο. Milestone — χωρίς περίοδο.
          <Field label={t('goals.loadTargetLabel', { unit: weightUnit })} className="w-40">
            <Input
              inputMode={countMetric ? 'numeric' : 'decimal'}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="h-10 font-mono tabular-nums"
            />
          </Field>
        ) : isSkillGoal ? (
          // Milestone: επίλεξε skill + πόσα σκαλιά (προτείνεται το σύνολο).
          // Χωρίς περίοδο/anchor/άθλημα — η κατάκτηση δεν έχει προθεσμία.
          <>
            <Field label={t('goals.skillLabel')}>
              {selectedSkill ? (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-full border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium">
                    {selectedSkill.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSkillId(null)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ) : (
                <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-md bg-elevated">
                  {skills.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => void pickSkill(s.id)}
                        className="w-full px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        {s.name}
                      </button>
                    </li>
                  ))}
                  {skills.length === 0 && (
                    <li className="px-3 py-2 text-sm text-muted-foreground">{t('goals.noSkills')}</li>
                  )}
                </ul>
              )}
            </Field>
            <Field label={t('goals.stepsTargetLabel')} className="w-32">
              <Input
                inputMode="numeric"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="h-10 font-mono tabular-nums"
              />
            </Field>
          </>
        ) : (
          <>
            <div className="flex gap-3">
              <Field
                label={`${t('goals.targetLabel')}${isVolume ? ` (${weightUnit})` : metricUnit ? ` (${metricUnit})` : ''}`}
                className="w-28"
              >
                <Input
                  inputMode={countMetric ? 'numeric' : 'decimal'}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="h-10 font-mono tabular-nums"
                />
              </Field>
              <Field label={t('goals.periodLabel')} className="flex-1">
                <div className="flex flex-wrap gap-2">
                  {BUILTIN_GOAL_PERIODS.map((p) => (
                    <button key={p} type="button" onClick={() => setPeriod(p)} className={chip(period === p)}>
                      {t(`goals.period.${p}`)}
                    </button>
                  ))}
                </div>
              </Field>
            </div>

            {/*
              Πότε μηδενίζει ο μετρητής. Δύο εξίσου σωστές νοοτροπίες, οπότε
              διαλέγει ο χρήστης — και εξηγούμε τη διαφορά από κάτω, γιατί
              «ημερολογιακό/κυλιόμενο» δεν λέει τίποτα από μόνο του.
            */}
            {period !== 'day' && period !== 'all' && (
              <Field label={t('goals.anchorLabel')}>
                <div className="flex gap-2">
                  {BUILTIN_PERIOD_ANCHORS.map((a) => (
                    <button key={a} type="button" onClick={() => setAnchor(a)} className={chip(anchor === a)}>
                      {t(`goals.anchor.${a}`)}
                    </button>
                  ))}
                </div>
                <span className="mt-1 text-xs leading-snug text-muted-foreground">
                  {t(`goals.anchorHint.${anchor}.${period}`)}
                </span>
              </Field>
            )}

          </>
        )}

        {exerciseScoped && (
          <Field label={t('goals.exerciseLabel')}>
            {selectedExercise ? (
              // Επιλεγμένη άσκηση — δείχνεται σαν chip με «καθάρισμα», όχι χαμένη
              // μέσα σε ένα dropdown.
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-2 rounded-full border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium">
                  {selectedExercise.name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setExerciseId(null);
                    setExerciseQuery('');
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  {t('goals.all')}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <Input
                  value={exerciseQuery}
                  onChange={(e) => setExerciseQuery(e.target.value)}
                  placeholder={t('workout.searchExercises')}
                  className="h-10"
                />
                {exerciseQuery.trim() !== '' && (
                  <ul className="max-h-44 divide-y divide-border/60 overflow-y-auto rounded-md bg-elevated">
                    {exerciseMatches.map((e) => (
                      <li key={e.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setExerciseId(e.id);
                            setExerciseQuery('');
                          }}
                          className="w-full px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          {e.name}
                        </button>
                      </li>
                    ))}
                    {!exerciseExact && (
                      <li>
                        <button
                          type="button"
                          onClick={() => void createExerciseNow(exerciseQuery)}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-primary transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <Plus className="h-4 w-4 shrink-0" />
                          {t('goals.createNewExercise', { name: exerciseQuery.trim() })}
                        </button>
                      </li>
                    )}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">{t('goals.exerciseAllHint')}</p>
              </div>
            )}
          </Field>
        )}

        <Field label={t('goals.nameLabel')}>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={preview}
            className="h-10"
          />
        </Field>

        <div className="rounded-lg bg-muted/40 px-3 py-2.5">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            {t('goals.preview')}
          </p>
          <p className="mt-1 text-sm font-medium">{label.trim() || preview}</p>
        </div>

        {saveError && (
          <p className="text-xs text-destructive" role="alert">
            {t('common.saveError')}
          </p>
        )}
        <Button className="w-full" loading={busy} onClick={() => void save()} disabled={!valid}>
          {t('common.save')}
        </Button>
      </div>
    </BottomSheet>
  );
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn('flex flex-col gap-1.5', className)}>
      <span className="text-xs uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
