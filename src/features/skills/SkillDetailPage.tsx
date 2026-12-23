import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUpDown, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Label,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  achieveStep,
  addSkillStep,
  getSkillWithSteps,
  getStepCompletions,
  getSkillProgress,
  removeSkillStep,
  undoStep,
  updateSkillStep,
  deleteSkill,
  localDay,
} from '@/lib/db/queries';
import { dateAxis } from '@/components/charts/timeRange';
import { useAppSettings } from '@/hooks/useAppSettings';
import { afterOverlayCloses } from '@/hooks/useOverlay';
import { formatDay } from '@/lib/format';
import { skillText, skillUnit } from '@/lib/skillText';
import { formatWeight, parseWeightToKg, toDisplayWeight } from '@/lib/units';
import type { SkillStep } from '@/lib/db/types';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SkillMark } from '@/components/SkillMark';
import { ConfirmDialog } from '@/components/ui/dialog';
import { MoveButtons, ReorderBar } from '@/components/ui/reorder';
import {
  ACCENT_FILL_ID,
  ACTIVE_DOT,
  CHART_GOLD,
  CHART_GRID,
  CHART_MOTION,
  CHART_STROKE,
  CHART_STROKE_WIDTH,
  CHART_TICK,
  ChartGradientDefs,
  TOOLTIP_STYLE,
} from '@/components/charts/chartTheme';
import { StepFormSheet } from './components/StepFormSheet';
import { moveSkillStep } from './skillSteps';
import { SectionTitle } from '@/components/ui/Section';
import { cn } from '@/lib/utils';
import { LoadingState, MissingState } from '@/components/ui/loading-state';

interface LadderPoint {
  date: string;
  stepNumber: number;
  stepName: string;
  value: number;
  unit: string;
  addedWeight: number | null;
}

interface LadderDotProps {
  cx?: number;
  cy?: number;
  payload?: LadderPoint;
}

/** Χρυσή κουκκίδα όταν το βήμα κατακτήθηκε ΜΕ επιπλέον βάρος — ίδιο σήμα με τα PR. */
function LadderDot({ cx, cy, payload }: LadderDotProps) {
  if (cx == null || cy == null) return null;
  const weighted = payload?.addedWeight != null;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={weighted ? 4 : 2}
      fill={weighted ? CHART_GOLD : 'hsl(var(--primary))'}
      strokeWidth={0}
    />
  );
}

/**
 * Η «σκάλα» ενός skill — το moat του Anabasis.
 * Κάθε βήμα δείχνει στόχο (hold/reps), αν έχει κατακτηθεί, και επιτρέπει
 * καταγραφή της επίδοσης. Τα κλειδωμένα βήματα φαίνονται, αλλά υποτονισμένα:
 * ο αθλητής πρέπει να βλέπει πού πάει, όχι μόνο πού είναι.
 */
export function SkillDetailPage() {
  const { t } = useTranslation();
  const unit = useAppSettings()?.weight_unit ?? 'kg';
  const navigate = useNavigate();
  const { skillId = '' } = useParams();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [weightDraft, setWeightDraft] = useState<Record<string, string>>({});
  const [addingStep, setAddingStep] = useState(false);
  const [editingStep, setEditingStep] = useState<SkillStep | null>(null);
  const [deleteStepId, setDeleteStepId] = useState<string | null>(null);
  const [deleteSkillOpen, setDeleteSkillOpen] = useState(false);
  const [deleteSkillBlock, setDeleteSkillBlock] = useState<'in_use' | 'builtin' | null>(null);
  const [reordering, setReordering] = useState(false);

  // Μαζί, αλλιώς μια μισοανεβασμένη σκάλα φαινόταν για μια στιγμή «0 από 5».
  const data = useLiveQuery(async () => {
    const ladder = await getSkillWithSteps(skillId);
    return (
      ladder && { ...ladder, completions: await getStepCompletions(ladder.steps.map((s) => s.id)) }
    );
  }, [skillId]);
  const progress = useLiveQuery(() => getSkillProgress(skillId), [skillId]);

  if (data === undefined) return <LoadingState label={t('common.loading')} />;
  if (data === null) return <MissingState label={t('skills.notFound')} />;

  const { skill, steps, completions } = data;
  const doneCount = steps.filter((s) => completions.has(s.id)).length;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;
  // Πρώτο μη-ολοκληρωμένο = το τρέχον· ό,τι έπεται είναι κλειδωμένο.
  const currentIdx = steps.findIndex((s) => !completions.has(s.id));
  const stepById = new Map(steps.map((s) => [s.id, s]));
  const unitSuggestions = [...new Set(steps.map((s) => s.target_unit))];
  const masteredSkill = progress?.status === 'mastered';
  const lastAchieved = steps
    .map((step) => ({ step, completion: completions.get(step.id) }))
    .filter((row) => row.completion != null)
    .sort((a, b) => b.completion!.achieved_at.localeCompare(a.completion!.achieved_at))[0];

  const onDeleteSkill = async () => {
    const result = await deleteSkill(skill.id);
    if (result.deleted) {
      afterOverlayCloses(() => navigate('/skills'));
    } else {
      setDeleteSkillBlock(result.reason);
    }
  };

  const plus = (kg: number | null) => (kg == null ? '' : ` + ${formatWeight(kg, unit)}`);

  const onAchieve = async (step: SkillStep) => {
    const value = Number(draft[step.id]);
    const extra = Number(weightDraft[step.id]);
    // Κενό πεδίο = έπιασες ακριβώς τον στόχο.
    await achieveStep(
      skillId,
      step.id,
      value > 0 ? value : step.target_value,
      extra > 0 ? parseWeightToKg(extra, unit) : null,
    );
    setDraft({});
    setWeightDraft({});
  };

  // Η πρόοδος της σκάλας στον χρόνο — πότε πέτυχες κάθε βήμα, με πόσο βάρος.
  // Αυτό είναι ΤΟ chart του skill (owner feedback: progression πρέπει να φαίνεται).
  const ladderPoints: LadderPoint[] = steps
    .map((step) => {
      const c = completions.get(step.id);
      if (!c) return null;
      return {
        // ΤΟΠΙΚΗ μέρα — το slice του ISO έδινε τη χθεσινή UTC μέρα για 00:00–03:00.
        date: localDay(new Date(c.achieved_at)),
        stepNumber: step.step_number,
        stepName: step.name,
        value: c.achieved_value,
        unit: step.target_unit,
        addedWeight: c.added_weight_kg,
      };
    })
    .filter((p): p is LadderPoint => p !== null)
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="space-y-6">
      {/* Χωρίς δικό του «← Skills»: το NavBar δίνει ήδη back (parentRoute), και
          δύο βέλη πίσω σε 60px ήταν ακριβώς το bug του WorkoutDetail. */}
      <header className="space-y-3">
        <div className="flex items-start gap-3">
          <SkillMark code={skill.short_code} name={skill.name} className="h-12 w-12 text-sm" />
          <div className="min-w-0 flex-1">
            <h1 className="break-words font-display text-2xl font-semibold tracking-tight">
              {skill.name}
            </h1>
            {/* Ο τελικός στόχος είναι το «τι» του skill — υπότιτλος, όχι μία
                ακόμα γραμμή «Goal: …» ανάμεσα σε ισοβαρή blocks. */}
            <p className="text-sm text-muted-foreground">{skillText(skill.ultimate_goal)}</p>
            {masteredSkill && (
              <span className="mt-1.5 inline-block rounded-full bg-gold/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-gold-strong">
                ★ {t('skills.mastered')}
              </span>
            )}
          </div>
          {/* Διαγραφή μόνο για ΔΙΚΑ ΣΟΥ skills — τα builtin αρχειοθετούνται. */}
          {skill.user_id !== null && (
            <button
              type="button"
              onClick={() => {
                setDeleteSkillBlock(null);
                setDeleteSkillOpen(true);
              }}
              aria-label={t('skills.deleteSkill')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
        {deleteSkillBlock && (
          <p className="text-xs text-destructive" role="alert">
            {t(deleteSkillBlock === 'builtin' ? 'skills.deleteBlockedBuiltin' : 'skills.deleteBlockedInUse')}
          </p>
        )}
        {skill.description && (
          <p className="text-sm leading-relaxed text-muted-foreground">{skillText(skill.description)}</p>
        )}

        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">
              {doneCount}/{steps.length} {t('skills.stepsDone')}
            </span>
            <span className="font-mono tabular-nums">{pct}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                'h-full rounded-full transition-all',
                progress?.status === 'mastered' ? 'bg-gold' : 'bg-primary',
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          {!masteredSkill && steps[currentIdx ?? -1] && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t('skills.currentStep')}:{' '}
              <span className="font-medium text-foreground">{steps[currentIdx!]!.name}</span>
              {' · '}
              {t('skills.nextTarget')}:{' '}
              <span className="font-mono tabular-nums">
                {steps[currentIdx!]!.target_value} {skillUnit(steps[currentIdx!]!.target_unit)}
                {plus(steps[currentIdx!]!.added_weight_kg)}
              </span>
            </p>
          )}
          {lastAchieved && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t('skills.lastAchieved')}:{' '}
              <span className="font-mono tabular-nums">
                {lastAchieved.completion!.achieved_value} {skillUnit(lastAchieved.step.target_unit)}
              </span>{' '}
              · {formatDay(lastAchieved.completion!.achieved_at)}
            </p>
          )}
        </div>
      </header>

      {/*
        Η σκάλα — κύκλοι συνδεδεμένοι με κάθετη γραμμή, όχι ξεχωριστές
        κάρτες. Το κλειδωμένο βήμα ΜΕΝΕΙ ορατό (απλά υποτονισμένο): ο
        αθλητής πρέπει να βλέπει πού πάει, όχι μόνο πού είναι.
      */}
      {reordering && <ReorderBar onDone={() => setReordering(false)} />}
      <ol className="stagger">
        {steps.map((step, i) => {
          const done = completions.get(step.id);
          const isCurrent = i === currentIdx;
          const locked = currentIdx !== -1 && i > currentIdx;
          const isLast = i === steps.length - 1;
          // Η κορυφή της σκάλας, όταν το skill έχει κατακτηθεί — το ένα
          // σημείο που παίρνει χρυσό αντί για accent (gold = ΜΟΝΟ επίτευξη).
          const isPeak = done && masteredSkill && isLast;

          return (
            <li key={step.id} className="flex gap-3 pb-5 last:pb-0">
              <div className="flex flex-col items-center">
                <span
                  className={cn(
                    'z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors',
                    isPeak
                      ? 'bg-gold text-background'
                      : done
                        ? 'bg-primary text-primary-foreground'
                        : isCurrent
                          ? 'animate-ladder-step bg-elevated text-primary ring-2 ring-primary'
                          : 'bg-muted text-muted-foreground',
                  )}
                >
                  {done ? '✓' : step.step_number}
                </span>
                {!isLast && (
                  <span
                    aria-hidden
                    className={cn('mt-1 w-px flex-1', done ? 'bg-primary/50' : 'bg-border')}
                  />
                )}
              </div>

              <div
                className={cn(
                  'min-w-0 flex-1 rounded-lg px-3 py-2.5 transition-colors',
                  isCurrent && 'bg-elevated',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <p
                    className={cn(
                      'text-sm font-medium',
                      locked && 'text-muted-foreground',
                    )}
                  >
                    {step.name}
                  </p>
                  <div className="-my-2 -mr-2 shrink-0">
                    {reordering ? (
                      <MoveButtons
                        name={step.name}
                        index={i}
                        count={steps.length}
                        onMove={(delta) => void moveSkillStep(skillId, step.id, delta)}
                      />
                    ) : (
                      <ActionMenu
                        name={step.name}
                        actions={[
                          {
                            label: t('skills.editStep'),
                            Icon: Pencil,
                            onSelect: () => setEditingStep(step),
                          },
                          ...(steps.length > 1
                            ? [
                                {
                                  label: t('common.reorder'),
                                  Icon: ArrowUpDown,
                                  onSelect: () => setReordering(true),
                                },
                              ]
                            : []),
                          {
                            label: t('skills.deleteStep'),
                            Icon: Trash2,
                            onSelect: () => setDeleteStepId(step.id),
                            destructive: true,
                          },
                        ]}
                      />
                    )}
                  </div>
                </div>
                {step.description && (
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {skillText(step.description)}
                  </p>
                )}
                <p className="mt-1.5 font-mono text-xs tabular-nums">
                  {t('skills.target')}: {step.target_value} {skillUnit(step.target_unit)}
                  {plus(step.added_weight_kg)}
                </p>
                {/* Η αλυσίδα προαπαιτούμενων — γραμμική, ένα βήμα ξεκλειδώνει το επόμενο. */}
                {step.prerequisites.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('skills.requires')}:{' '}
                    {step.prerequisites
                      .map((id) => stepById.get(id)?.name)
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                )}

                {done && (
                  <p className="mt-2 text-xs text-primary">
                    {t('skills.achieved')}:{' '}
                    <span className="font-mono tabular-nums">
                      {done.achieved_value} {skillUnit(step.target_unit)}
                      <span className="text-gold-strong">{plus(done.added_weight_kg)}</span>
                    </span>
                    {' · '}
                    {formatDay(done.achieved_at)}
                  </p>
                )}

                {isCurrent && (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-sm">
                    <label className="flex flex-col justify-end gap-1 text-xs text-muted-foreground">
                      {t('skills.yourResult', { unit: skillUnit(step.target_unit) })}
                      <Input
                        type="number"
                        className="h-11 font-mono tabular-nums"
                        placeholder={String(step.target_value)}
                        value={draft[step.id] ?? ''}
                        onChange={(e) => setDraft({ [step.id]: e.target.value })}
                      />
                    </label>
                    <label className="flex flex-col justify-end gap-1 text-xs text-muted-foreground">
                      {t('skills.addedWeight')} ({unit})
                      <Input
                        type="number"
                        className="h-11 font-mono tabular-nums"
                        placeholder={String(
                          step.added_weight_kg == null
                            ? 0
                            : toDisplayWeight(step.added_weight_kg, unit),
                        )}
                        value={weightDraft[step.id] ?? ''}
                        onChange={(e) => setWeightDraft({ [step.id]: e.target.value })}
                      />
                    </label>
                    <Button className="col-span-2" onClick={() => void onAchieve(step)}>
                      {t('skills.markAchieved')}
                    </Button>
                  </div>
                )}

                {done && (
                  <button
                    type="button"
                    className="mt-2 flex min-h-11 items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => void undoStep(skillId, step.id)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    {t('skills.undoAchieved')}
                  </button>
                )}

                {step.benchmark_video_url && (
                  <a
                    href={step.benchmark_video_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block text-xs text-primary underline-offset-2 hover:underline"
                  >
                    {t('skills.watchBenchmark')}
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {/*
        Οι στόχοι είναι ΠΡΟΤΑΣΕΙΣ, όχι πρότυπο — οι πηγές διαφωνούν ανοιχτά
        (10-15s ως 30-60s για το ίδιο βήμα). Υποσημείωση της σκάλας, όχι
        banner στο header: ένας αρχάριος πρέπει να το διαβάσει, αλλά όχι πριν
        καν δει τι είναι το skill.
      */}
      <p className="px-1 text-xs leading-snug text-muted-foreground">
        {t('skills.targetsAreSuggestions')}
      </p>

      {/* Πρόοδος στον χρόνο — πότε πέτυχες κάθε βήμα, με πόσο βάρος. Χρυσή
          κουκκίδα = weighted completion (ίδιο σήμα με PR), χρυσή γραμμή = κορυφή. */}
      <section className="space-y-2">
        <SectionTitle>{t('skills.progressOverTime')}</SectionTitle>
        {ladderPoints.length < 2 ? (
          <div className="rounded-xl bg-card p-6 text-center text-sm text-muted-foreground">
            {t('skills.progressNeedMore')}
          </div>
        ) : (
          <div className="rounded-xl bg-card p-4">
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={ladderPoints} margin={{ top: 4, right: 6, bottom: 0, left: -18 }}>
                  <ChartGradientDefs />
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
                  <XAxis {...dateAxis(ladderPoints)} />
                  <YAxis
                    dataKey="stepNumber"
                    domain={[1, Math.max(steps.length, 2)]}
                    allowDecimals={false}
                    tick={CHART_TICK}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    labelFormatter={(d: string) => formatDay(d)}
                    formatter={(_value: number, _name: string, entry: { payload?: LadderPoint }) => {
                      const p = entry.payload;
                      if (!p) return ['', ''];
                      return [`${p.value} ${skillUnit(p.unit)}${plus(p.addedWeight)}`, p.stepName];
                    }}
                  />
                  {!masteredSkill && (
                    <ReferenceLine y={steps.length} stroke={CHART_GOLD} strokeDasharray="4 3">
                      <Label
                        value={t('skills.mastered')}
                        position="insideTopRight"
                        fill={CHART_GOLD}
                        className="text-xs"
                      />
                    </ReferenceLine>
                  )}
                  <Area
                    {...CHART_MOTION}
                    type="stepAfter"
                    dataKey="stepNumber"
                    stroke={CHART_STROKE}
                    strokeWidth={CHART_STROKE_WIDTH}
                    fill={`url(#${ACCENT_FILL_ID})`}
                    dot={(props: LadderDotProps) => (
                      <LadderDot key={props.payload?.date} cx={props.cx} cy={props.cy} payload={props.payload} />
                    )}
                    activeDot={ACTIVE_DOT}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </section>

      <Button variant="outline" className="w-full" onClick={() => setAddingStep(true)}>
        <Plus className="h-4 w-4" />
        {t('skills.addStep')}
      </Button>

      <StepFormSheet
        open={addingStep}
        onClose={() => setAddingStep(false)}
        unitSuggestions={unitSuggestions}
        onSubmit={async (input) => {
          await addSkillStep(skillId, input);
        }}
      />
      <StepFormSheet
        open={editingStep != null}
        onClose={() => setEditingStep(null)}
        initial={editingStep ?? undefined}
        unitSuggestions={unitSuggestions}
        onSubmit={(input) => {
          if (!editingStep) return;
          return updateSkillStep(editingStep.id, {
            name: input.name,
            description: input.description ?? '',
            target_type: input.target_type ?? 'hold',
            target_value: input.target_value ?? 0,
            target_unit: input.target_unit ?? 'sec',
            added_weight_kg: input.added_weight_kg ?? null,
            benchmark_video_url: input.benchmark_video_url ?? null,
          });
        }}
      />
      <ConfirmDialog
        open={deleteStepId != null}
        title={t('skills.deleteStepConfirmTitle')}
        description={t('skills.deleteStepConfirmDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (deleteStepId) void removeSkillStep(deleteStepId);
          setDeleteStepId(null);
        }}
        onCancel={() => setDeleteStepId(null)}
      />
      <ConfirmDialog
        open={deleteSkillOpen}
        title={t('skills.deleteSkillConfirmTitle')}
        description={t('skills.deleteSkillConfirmDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          setDeleteSkillOpen(false);
          void onDeleteSkill();
        }}
        onCancel={() => setDeleteSkillOpen(false)}
      />
    </div>
  );
}
