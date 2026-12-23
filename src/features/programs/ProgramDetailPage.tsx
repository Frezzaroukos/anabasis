import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { v4 as uuid } from 'uuid';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Link2,
  Pencil,
  Play,
  Plus,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  addProgramExercise,
  createProgramDay,
  deleteProgramDay,
  getProgramAdherence,
  getProgramDayWithExercises,
  getProgramWithExercises,
  listActivities,
  listProgramDays,
  renameProgram,
  renameProgramDay,
  setProgramDescription,
  reorderProgramDays,
  setProgramTarget,
  listExercises,
  removeProgramExercise,
  reorderProgramExercises,
  startWorkoutFromProgram,
  startWorkoutFromProgramDay,
  updateProgramExercise,
} from '@/lib/db/queries';
import type { Exercise, ProgramExercise } from '@/lib/db/types';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { ActionMenu, type MenuAction } from '@/components/ui/ActionMenu';
import { ConfirmDialog } from '@/components/ui/dialog';
import { MoveButtons, ReorderBar } from '@/components/ui/reorder';
import { useToast } from '@/components/ui/toast-context';
import { ExercisePickerSheet } from './components/ExercisePickerSheet';
import { ProgramExerciseRow } from './components/ProgramExerciseRow';
import { flattenGroupOrder, groupProgramExercises, type ProgramGroup } from './utils';
import { cn, moveItem } from '@/lib/utils';
import { LoadingState } from '@/components/ui/loading-state';

/**
 * Ο editor ενός προγράμματος — «πρότυπο», όχι προπόνηση. Δουλεύει πάνω σε
 * στόχους (target_sets/reps/weight/hold) και δεν γράφει σετ.
 *
 * v12: πρόγραμμα → μέρες (program_days) → ασκήσεις. Ένα πρόγραμμα ΧΩΡΙΣ μέρες
 * δείχνει μία σιωπηρή μέρα (program_day_id null) όπως πριν· «+ Προσθήκη
 * ημερών» τη μετατρέπει σε δομημένη (πρώτη μέρα + μεταφορά των υπαρχόντων
 * γραμμών σε αυτή). Η ενεργή καρτέλα μέρας ορίζει πού πάνε οι νέες ασκήσεις.
 *
 * Η σειρά αλλάζει σε επίπεδο ΟΜΑΔΑΣ (μονή άσκηση ή ολόκληρη αλυσίδα
 * superset/dropset), ώστε να μη σπάει ποτέ μια αλυσίδα. Το «Superset με
 * προηγούμενη» ενώνει την ομάδα με την ακριβώς προηγούμενή της.
 */
export function ProgramDetailPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { programId = '' } = useParams();

  const data = useLiveQuery(() => getProgramWithExercises(programId), [programId]);
  const adherence = useLiveQuery(() => getProgramAdherence(programId), [programId]);
  const allExercises = useLiveQuery(() => listExercises(), [], []);
  const exerciseById = useMemo(
    () => new Map(allExercises.map((e) => [e.id, e])),
    [allExercises],
  );
  const days = useLiveQuery(() => listProgramDays(programId), [programId], []);
  const activities = useLiveQuery(() => listActivities(true), [], []);

  useEffect(() => {
    if (data?.program.name) setNameDraft(data.program.name);
  }, [data?.program.name]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [activeDayId, setActiveDayId] = useState<string | null>(null);
  const [addingDay, setAddingDay] = useState(false);
  const [newDayName, setNewDayName] = useState('');
  const [dayBusy, setDayBusy] = useState(false);
  const [renamingName, setRenamingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [renamingDayId, setRenamingDayId] = useState<string | null>(null);
  const [renameDayDraft, setRenameDayDraft] = useState('');
  const [deleteDayId, setDeleteDayId] = useState<string | null>(null);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [reordering, setReordering] = useState(false);

  // Όταν φορτώνουν/αλλάζουν οι μέρες, κράτα την ενεργή έγκυρη — προεπιλογή στην
  // πρώτη μέρα αν υπάρχουν μέρες, αλλιώς σιωπηρή μέρα (null = flat πρόγραμμα).
  useEffect(() => {
    if (days.length === 0) {
      if (activeDayId != null) setActiveDayId(null);
      return;
    }
    if (activeDayId == null || !days.some((d) => d.id === activeDayId)) {
      setActiveDayId(days[0]!.id);
    }
  }, [days, activeDayId]);

  const dayId = days.length > 0 ? activeDayId : null;
  const activeDayData = useLiveQuery(
    () => (dayId ? getProgramDayWithExercises(dayId) : null),
    [dayId],
  );

  if (!data) {
    return <LoadingState label={t('common.loading')} />;
  }

  const { program } = data;
  const structured = days.length > 0;
  const activeDay = structured ? (days.find((d) => d.id === activeDayId) ?? null) : null;
  // structured + μέρα ακόμα δεν έχει φορτώσει → κενή λίστα προσωρινά (όχι το flat πλάνο).
  const exercises = structured ? (activeDayData?.exercises ?? []) : data.exercises;
  const groups = groupProgramExercises(exercises);

  const persistOrder = async (nextGroups: ProgramGroup[]) => {
    await reorderProgramExercises(flattenGroupOrder(nextGroups));
  };

  const linkWithPrevious = async (index: number) => {
    if (index <= 0) return;
    const prev = groups[index - 1];
    const cur = groups[index];
    if (!prev || !cur) return;
    const key = prev.kind === 'single' ? uuid() : prev.key;
    const merged: ProgramGroup = {
      key,
      kind: 'superset',
      items: [...prev.items, ...cur.items],
    };
    await Promise.all(
      merged.items.map((item) => updateProgramExercise(item.id, { group_key: key })),
    );
    await persistOrder([...groups.slice(0, index - 1), merged, ...groups.slice(index + 1)]);
  };

  /** Μια αλυσίδα με μία μόνο άσκηση δεν είναι πια αλυσίδα. */
  const dissolveIfAlone = async (group: ProgramGroup, leavingId: string) => {
    const remaining = group.items.filter((i) => i.id !== leavingId);
    if (remaining.length === 1) {
      await updateProgramExercise(remaining[0]!.id, { group_key: null });
    }
  };

  const unlinkItem = async (group: ProgramGroup, itemId: string) => {
    await updateProgramExercise(itemId, { group_key: null });
    await dissolveIfAlone(group, itemId);
  };

  const deleteItem = async (group: ProgramGroup, itemId: string) => {
    await removeProgramExercise(itemId);
    await dissolveIfAlone(group, itemId);
  };

  const nameOf = (item: ProgramExercise) => exerciseById.get(item.exercise_id)?.name ?? '';

  const actionsFor = (group: ProgramGroup, index: number, item: ProgramExercise): MenuAction[] => [
    ...(index > 0
      ? [
          {
            label: t('programs.supersetWithPrevious'),
            Icon: Link2,
            onSelect: () => void linkWithPrevious(index),
          },
        ]
      : []),
    ...(group.kind !== 'single'
      ? [
          {
            label: t('programs.unlink'),
            Icon: Unlink,
            onSelect: () => void unlinkItem(group, item.id),
          },
        ]
      : []),
    ...(groups.length > 1
      ? [{ label: t('common.reorder'), Icon: ArrowUpDown, onSelect: () => setReordering(true) }]
      : []),
    {
      label: t('programs.removeExercise'),
      Icon: Trash2,
      onSelect: () => void deleteItem(group, item.id),
      destructive: true,
    },
  ];

  // Στοχεύει την ενεργή μέρα (ή null = flat πρόγραμμα, όπως πριν το v12).
  const onPickMany = async (picked: Exercise[]) => {
    await Promise.all(
      picked.map((e) =>
        addProgramExercise(program.id, {
          exercise_id: e.id,
          program_day_id: activeDayId,
          target_sets: 3,
        }),
      ),
    );
  };

  const onStart = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const started = await startWorkoutFromProgram(program.id);
      if (started) navigate('/workout/active');
      else showToast({ message: t('workout.alreadyOpen') });
    } finally {
      setStarting(false);
    }
  };

  const onStartDay = async () => {
    if (starting || !activeDayId) return;
    setStarting(true);
    try {
      const started = await startWorkoutFromProgramDay(activeDayId);
      if (started) navigate('/workout/active');
      else showToast({ message: t('workout.alreadyOpen') });
    } finally {
      setStarting(false);
    }
  };

  // «+ Μέρα» σε δομημένο πρόγραμμα: κενή νέα μέρα. Σε flat πρόγραμμα (καμία
  // μέρα ακόμα) = «split»: η πρώτη μέρα παίρνει όλες τις υπάρχουσες γραμμές.
  const onAddDay = async () => {
    const trimmed = newDayName.trim();
    if (!trimmed || dayBusy) return;
    setDayBusy(true);
    try {
      const wasFlat = days.length === 0;
      const day = await createProgramDay(program.id, trimmed);
      if (wasFlat) {
        await Promise.all(
          data.exercises.map((item) =>
            updateProgramExercise(item.id, { program_day_id: day.id }),
          ),
        );
      }
      setAddingDay(false);
      setNewDayName('');
      setActiveDayId(day.id);
    } finally {
      setDayBusy(false);
    }
  };

  const onConfirmRenameDay = async (id: string) => {
    const trimmed = renameDayDraft.trim();
    if (trimmed) await renameProgramDay(id, trimmed);
    setRenamingDayId(null);
  };

  const dayIndex = days.findIndex((d) => d.id === activeDayId);
  const moveDay = (delta: -1 | 1) =>
    void reorderProgramDays(
      program.id,
      moveItem(days, dayIndex, delta).map((d) => d.id),
    );

  const onDeleteDay = async (id: string) => {
    await deleteProgramDay(id);
    setActiveDayId(null);
    setDeleteDayId(null);
  };

  return (
    <div className="space-y-6">
      {/* Χωρίς δικό του «← Programs»: το NavBar δίνει back (parentRoute /programs/:id). */}
      <header className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          {renamingName ? (
            <div className="flex min-w-0 flex-1 gap-2">
              <Input
                autoFocus
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void renameProgram(program.id, nameDraft.trim()).then(() => setRenamingName(false));
                  if (e.key === 'Escape') setRenamingName(false);
                }}
                aria-label={t('programs.namePlaceholder')}
              />
              <Button
                size="sm"
                disabled={!nameDraft.trim()}
                onClick={() => {
                  void renameProgram(program.id, nameDraft.trim()).then(() => setRenamingName(false));
                }}
              >
                {t('common.save')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRenamingName(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="min-w-0 truncate font-display text-2xl font-semibold tracking-tight">
                  {program.name}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(program.name);
                    setRenamingName(true);
                  }}
                  aria-label={t('programs.renameProgram')}
                  className="shrink-0 rounded-md p-2 text-muted-foreground tap:p-3.5 transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Pencil className="h-4 w-4" />
                </button>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {activities.find((a) => a.key === program.activity_kind)?.label ?? program.activity_kind}
              </span>
            </>
          )}
        </div>

        {/* Περιγραφή — προαιρετική, επεξεργάσιμη inline. Δεν υπάρχει «άδειο
            κουτί»: χωρίς περιγραφή δείχνεται μόνο το «+ προσθήκη». */}
        {editingDesc ? (
          <div className="flex flex-col gap-2">
            <Textarea
              autoFocus
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditingDesc(false);
              }}
              rows={2}
              placeholder={t('programs.descriptionPlaceholder')}
              aria-label={t('programs.descriptionLabel')}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => {
                  void setProgramDescription(program.id, descDraft).then(() => setEditingDesc(false));
                }}
              >
                {t('common.save')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditingDesc(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        ) : program.description ? (
          <button
            type="button"
            onClick={() => {
              setDescDraft(program.description ?? '');
              setEditingDesc(true);
            }}
            className="w-full rounded-md text-left text-sm leading-relaxed text-muted-foreground ring-offset-background transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {program.description}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDescDraft('');
              setEditingDesc(true);
            }}
            className="flex h-11 items-center text-xs text-muted-foreground underline-offset-2 ring-offset-background transition-colors hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            + {t('programs.addDescription')}
          </button>
        )}

        {/* Στόχος συχνότητας/εβδομάδα — habit nudge για casual, adherence για serious */}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('programs.weeklyTarget')}</span>
          <button
            type="button"
            aria-label={t('programs.decrease')}
            onClick={() =>
              void setProgramTarget(
                program.id,
                Math.max(0, (program.target_sessions_per_week ?? 0) - 1) || null,
              )
            }
            className="h-11 w-11 rounded-md bg-muted text-base text-muted-foreground ring-offset-background transition-all duration-150 hover:bg-accent hover:text-accent-foreground active:scale-90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            −
          </button>
          <span className="w-8 text-center font-mono text-base tabular-nums">
            {program.target_sessions_per_week ?? '—'}
          </span>
          <button
            type="button"
            aria-label={t('programs.increase')}
            onClick={() =>
              void setProgramTarget(program.id, (program.target_sessions_per_week ?? 0) + 1)
            }
            className="h-11 w-11 rounded-md bg-muted text-base text-muted-foreground ring-offset-background transition-all duration-150 hover:bg-accent hover:text-accent-foreground active:scale-90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            +
          </button>
          {adherence && (
            <span className="ml-1 rounded-full bg-primary/10 px-2 py-0.5 font-mono text-xs tabular-nums text-primary">
              {adherence.completedThisWeek}/{adherence.target} {t('programs.thisWeek')}
            </span>
          )}
        </div>
      </header>

      {/* Μέρες (v12): tabs σαν ρουτίνες Hevy. Χωρίς μέρες = flat πρόγραμμα, όπως πριν. */}
      {structured ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {days.map((day, index) => (
              <button
                key={day.id}
                type="button"
                onClick={() => setActiveDayId(day.id)}
                aria-label={`${t('programs.day')} ${index + 1}: ${day.name}`}
                aria-pressed={day.id === activeDayId}
                className={cn(
                  'flex h-11 shrink-0 items-center rounded-md px-4 text-sm font-medium ring-offset-background transition-all duration-150 active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  day.id === activeDayId
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                {day.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAddingDay(true)}
              aria-label={t('programs.addDay')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground ring-offset-background transition-all duration-150 hover:bg-accent hover:text-foreground active:scale-90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {addingDay && (
            <div className="animate-rise-in flex gap-2 rounded-xl bg-elevated p-3">
              <Input
                autoFocus
                value={newDayName}
                onChange={(e) => setNewDayName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void onAddDay();
                  if (e.key === 'Escape') setAddingDay(false);
                }}
                placeholder={t('programs.dayNamePlaceholder')}
                aria-label={t('programs.dayNamePlaceholder')}
              />
              <Button disabled={!newDayName.trim() || dayBusy} onClick={() => void onAddDay()}>
                {t('common.save')}
              </Button>
              <Button variant="ghost" onClick={() => setAddingDay(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          )}

          {activeDay && (
            <div className="flex items-center justify-between gap-2">
              {renamingDayId === activeDay.id ? (
                <div className="flex flex-1 gap-2">
                  <Input
                    autoFocus
                    value={renameDayDraft}
                    onChange={(e) => setRenameDayDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void onConfirmRenameDay(activeDay.id);
                      if (e.key === 'Escape') setRenamingDayId(null);
                    }}
                    aria-label={t('programs.dayNamePlaceholder')}
                  />
                  <Button onClick={() => void onConfirmRenameDay(activeDay.id)}>
                    {t('common.save')}
                  </Button>
                  <Button variant="ghost" onClick={() => setRenamingDayId(null)}>
                    {t('common.cancel')}
                  </Button>
                </div>
              ) : (
                <>
                  <h2 className="min-w-0 break-words font-display text-lg font-semibold tracking-tight">
                    {activeDay.name}
                  </h2>
                  <ActionMenu
                    name={activeDay.name}
                    className="-my-2 -mr-2"
                    actions={[
                      {
                        label: t('programs.renameDay'),
                        Icon: Pencil,
                        onSelect: () => {
                          setRenamingDayId(activeDay.id);
                          setRenameDayDraft(activeDay.name);
                        },
                      },
                      ...(dayIndex > 0
                        ? [
                            {
                              label: t('programs.moveDayLeft'),
                              Icon: ArrowLeft,
                              onSelect: () => moveDay(-1),
                            },
                          ]
                        : []),
                      ...(dayIndex < days.length - 1
                        ? [
                            {
                              label: t('programs.moveDayRight'),
                              Icon: ArrowRight,
                              onSelect: () => moveDay(1),
                            },
                          ]
                        : []),
                      {
                        label: t('programs.deleteDay'),
                        Icon: Trash2,
                        onSelect: () => setDeleteDayId(activeDay.id),
                        destructive: true,
                      },
                    ]}
                  />
                </>
              )}
            </div>
          )}

          <Button
            className="w-full"
            onClick={() => void onStartDay()}
            disabled={starting || !activeDayId || exercises.length === 0}
          >
            <Play className="h-4 w-4" />
            {t('programs.startDay')}
          </Button>
        </section>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setAddingDay(true)}
            className="flex h-11 items-center rounded-md px-1 text-xs text-muted-foreground underline-offset-2 ring-offset-background transition-colors hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            + {t('programs.addDays')}
          </button>

          {addingDay && (
            <div className="animate-rise-in space-y-2 rounded-xl bg-elevated p-3">
              <p className="text-xs leading-relaxed text-muted-foreground">{t('programs.addDaysHint')}</p>
              <div className="flex gap-2">
                <Input
                  autoFocus
                  value={newDayName}
                  onChange={(e) => setNewDayName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void onAddDay();
                    if (e.key === 'Escape') setAddingDay(false);
                  }}
                  placeholder={t('programs.dayNamePlaceholder')}
                  aria-label={t('programs.dayNamePlaceholder')}
                />
                <Button
                  disabled={!newDayName.trim() || dayBusy}
                  onClick={() => void onAddDay()}
                >
                  {t('common.save')}
                </Button>
                <Button variant="ghost" onClick={() => setAddingDay(false)}>
                  {t('common.cancel')}
                </Button>
              </div>
            </div>
          )}

          <Button
            className="w-full"
            onClick={() => void onStart()}
            disabled={starting || exercises.length === 0}
          >
            <Play className="h-4 w-4" />
            {t('programs.start')}
          </Button>
        </>
      )}

      {exercises.length === 0 ? (
        <div className="rounded-xl bg-card px-6 py-8 text-center">
          <p className="text-sm text-muted-foreground">{t('programs.noExercises')}</p>
        </div>
      ) : (
        <>
          {reordering && groups.length > 1 ? (
            <>
              <ReorderBar onDone={() => setReordering(false)} />
              <ul className="divide-y divide-border/60 rounded-xl bg-card">
                {groups.map((group, index) => {
                  const name = group.items.map(nameOf).join(' + ');
                  return (
                    <li key={group.key} className="flex items-center gap-2 py-1 pl-4 pr-1">
                      <span className="min-w-0 flex-1 break-words text-sm font-medium">{name}</span>
                      <MoveButtons
                        name={name}
                        index={index}
                        count={groups.length}
                        onMove={(delta) => void persistOrder(moveItem(groups, index, delta))}
                      />
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <ul className="stagger space-y-3">
              {groups.map((group, index) => (
                <li
                  key={group.key}
                  className={cn(
                    'overflow-hidden rounded-xl',
                    group.kind === 'single' ? 'bg-card' : 'bg-primary/5',
                  )}
                >
                  {group.kind !== 'single' && (
                    <p className="border-b border-border/40 px-3 py-2 text-xs font-semibold uppercase tracking-wider text-primary">
                      {t(group.kind === 'dropset' ? 'setType.dropset' : 'setType.superset')}
                    </p>
                  )}
                  <div className="divide-y divide-border/60">
                    {group.items.map((item) => {
                      const exercise = exerciseById.get(item.exercise_id);
                      if (!exercise) return null;
                      return (
                        <ProgramExerciseRow
                          key={item.id}
                          item={item}
                          exercise={exercise}
                          actions={actionsFor(group, index, item)}
                        />
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {exercises.length >= 2 && groups.every((g) => g.kind === 'single') && (
            <p className="text-sm text-muted-foreground">{t('programs.supersetHint')}</p>
          )}
        </>
      )}

      <Button variant="outline" className="w-full" onClick={() => setPickerOpen(true)}>
        <Plus className="h-4 w-4" />
        {t('workout.addExercise')}
      </Button>

      <ExercisePickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        mode="multi"
        onPick={() => {}}
        onPickMany={(list) => void onPickMany(list)}
      />

      <ConfirmDialog
        open={deleteDayId != null}
        title={t('common.deleteNamed', { name: days.find((d) => d.id === deleteDayId)?.name })}
        description={t('programs.deleteDayConfirmDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (deleteDayId) void onDeleteDay(deleteDayId);
        }}
        onCancel={() => setDeleteDayId(null)}
      />
    </div>
  );
}
