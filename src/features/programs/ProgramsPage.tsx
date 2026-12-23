import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowUpDown,
  Copy,
  History,
  LayoutTemplate,
  ListChecks,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  createProgram,
  duplicateProgram,
  listActivities,
  listPrograms,
  programFromLastWorkout,
  renameProgram,
  softDeleteProgram,
  startWorkoutFromProgram,
  startWorkoutFromProgramDay,
  createProgramFromTemplate,
  reorderPrograms,
} from '@/lib/db/queries';
import { getNextProgramDay } from '@/lib/db/schedule';
import { PROGRAM_TEMPLATES } from '@/lib/programTemplates';
import { db } from '@/lib/db';
import type { ActivityKind, ProgramDay } from '@/lib/db/types';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/dialog';
import { MoveButtons, ReorderBar } from '@/components/ui/reorder';
import { useToast } from '@/components/ui/toast-context';
import { moveItem } from '@/lib/utils';
import { ActivityChip } from '@/components/ActivityChip';

/**
 * Λίστα προγραμμάτων — πρότυπα προπόνησης που ο αθλητής φτιάχνει μία φορά και
 * ξαναχρησιμοποιεί. Το "Έναρξη" ξεκινά workout από το πρόγραμμα (queries.startWorkoutFromProgram
 * ΔΕΝ γράφει σετ, μόνο δίνει το πλάνο).
 */
export function ProgramsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const programs = useLiveQuery(() => listPrograms(), [], []);
  // Οι δραστηριότητες του ΧΡΗΣΤΗ (καμία σταθερή λίστα) — ίδια πηγή με τον
  // logger· ό,τι φτιάξει στο «Δραστηριότητες» εμφανίζεται κι εδώ.
  const activities = useLiveQuery(() => listActivities(true), [], []);
  const exerciseCounts = useLiveQuery(
    async () => {
      const rows = (await db.program_exercises.toArray()).filter((r) => r.deleted_at == null);
      const m = new Map<string, number>();
      for (const r of rows) m.set(r.program_id, (m.get(r.program_id) ?? 0) + 1);
      return m;
    },
    [],
    new Map<string, number>(),
  );
  // v12: μέρες ανά πρόγραμμα — δείχνει «Upper, Lower» αντί για μετρήματα ασκήσεων
  // σε δομημένα προγράμματα, σαν λίστα ρουτινών.
  const programDays = useLiveQuery(
    async () => {
      const rows = (await db.program_days.toArray()).filter((d) => d.deleted_at == null);
      const m = new Map<string, ProgramDay[]>();
      for (const r of rows) m.set(r.program_id, [...(m.get(r.program_id) ?? []), r]);
      for (const arr of m.values()) arr.sort((a, b) => a.position - b.position);
      return m;
    },
    [],
    new Map<string, ProgramDay[]>(),
  );

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ActivityKind>('strength');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [reordering, setReordering] = useState(false);

  const onPickTemplate = async (templateId: string) => {
    if (busy) return;
    const tpl = PROGRAM_TEMPLATES.find((x) => x.id === templateId);
    if (!tpl) return;
    setBusy(true);
    try {
      const p = await createProgramFromTemplate({
        name: t(tpl.nameKey),
        exercises: tpl.exercises,
      });
      setTemplatesOpen(false);
      navigate(`/programs/${p.id}`);
    } finally {
      setBusy(false);
    }
  };

  const onCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    const duplicate = programs.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase());
    if (duplicate) {
      setError(t('programs.duplicateName', { name: duplicate.name }));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const p = await createProgram(trimmed, kind);
      setCreating(false);
      setName('');
      setKind('strength');
      navigate(`/programs/${p.id}`);
    } finally {
      setBusy(false);
    }
  };

  const onFromLastWorkout = async () => {
    const trimmed = name.trim() || t('programs.lastWorkoutCopyName');
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const p = await programFromLastWorkout(trimmed);
      if (!p) {
        setError(t('programs.noCompletedWorkout'));
        return;
      }
      setCreating(false);
      setName('');
      navigate(`/programs/${p.id}`);
    } finally {
      setBusy(false);
    }
  };

  // Δομημένο πρόγραμμα → συνέχισε τον κύκλο από τη λιγότερο εκτελεσμένη μέρα
  // κατευθείαν στο logger. Ο editor παραμένει διαθέσιμος πατώντας το πρόγραμμα.
  const starting = useRef(false);
  const onStart = async (programId: string) => {
    // Διπλό πάτημα: το δεύτερο θα έβρισκε ανοιχτή την προπόνηση που άνοιξε το πρώτο.
    if (starting.current) return;
    starting.current = true;
    try {
      const hasDays = (programDays.get(programId)?.length ?? 0) > 0;
      const nextDay = hasDays ? await getNextProgramDay(programId) : null;
      const started = nextDay
        ? await startWorkoutFromProgramDay(nextDay.id)
        : await startWorkoutFromProgram(programId);
      if (started) navigate('/workout/active');
      else showToast({ message: t('workout.alreadyOpen') });
    } finally {
      starting.current = false;
    }
  };

  // Fork: «Upper A» → «Upper A (2)», μετά ανοίγει τον editor για μετονομασία/αλλαγές.
  const onDuplicate = async (programId: string) => {
    const copy = await duplicateProgram(programId);
    if (copy) navigate(`/programs/${copy.id}`);
  };

  const onConfirmRename = async (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      const dup = programs.find(
        (p) => p.id !== id && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
      );
      if (dup) {
        setError(t('programs.duplicateName', { name: dup.name }));
        return;
      }
      await renameProgram(id, trimmed);
    }
    setError(null);
    setRenamingId(null);
  };

  const moveProgram = (index: number, delta: -1 | 1) =>
    void reorderPrograms(moveItem(programs, index, delta).map((p) => p.id));

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t('programs.title')}
          </h1>
          {programs.length > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              {t('programs.count', { count: programs.length })}
            </p>
          )}
        </div>
        {!creating && (
          <div className="flex flex-col gap-2 min-[360px]:flex-row">
            <Button
              variant="outline"
              className="min-[360px]:flex-1 sm:flex-none"
              onClick={() => setTemplatesOpen((v) => !v)}
            >
              <LayoutTemplate className="h-4 w-4" />
              {t('programs.fromTemplate')}
            </Button>
            <Button
              className="min-[360px]:flex-1 sm:flex-none"
              onClick={() => setCreating(true)}
            >
              <Plus className="h-4 w-4" />
              {t('programs.newProgram')}
            </Button>
          </div>
        )}
      </header>

      {error && !creating && (
        <p className="text-xs text-destructive" role="alert">{error}</p>
      )}

      {templatesOpen && (
        <section className="animate-rise-in space-y-2 rounded-xl bg-elevated p-4">
          {/* Ένα πρόγραμμα ΕΙΝΑΙ ήδη αποθηκευμένο, επαναχρησιμοποιήσιμο πρότυπο:
              το πατάς εδώ και φτιάχνει ένα αντίγραφο που προσαρμόζεις. Έτσι
              «αποθήκευση custom template» = απλώς φτιάχνεις ένα πρόγραμμα. */}
          {programs.length > 0 && (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                {t('programs.reuseTitle')}
              </p>
              <ul className="grid gap-2">
                {programs.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setTemplatesOpen(false);
                        void onDuplicate(p.id);
                      }}
                      className="w-full rounded-lg bg-card px-4 py-3 text-left ring-offset-background transition-all duration-150 hover:bg-accent active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-medium">{p.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {(programDays.get(p.id)?.length ?? 0) > 0
                            ? t('programs.dayCount', { count: programDays.get(p.id)!.length })
                            : t('workout.summary.exercises', { count: exerciseCounts.get(p.id) ?? 0 })}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{t('programs.reuseHint')}</p>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="h-px bg-border/60" />
            </>
          )}
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {t('programs.templatesHint')}
          </p>
          <ul className="grid gap-2">
            {PROGRAM_TEMPLATES.map((tpl) => (
              <li key={tpl.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onPickTemplate(tpl.id)}
                  className="w-full rounded-lg bg-card px-4 py-3 text-left ring-offset-background transition-all duration-150 hover:bg-accent active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{t(tpl.nameKey)}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {t('workout.summary.exercises', { count: tpl.exercises.length })} · {tpl.daysPerWeek}×
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t(tpl.descriptionKey)}</p>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {creating && (
        <section className="animate-rise-in space-y-3 rounded-xl bg-elevated p-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {t('programs.nameLabel')}
            </span>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('programs.namePlaceholder')}
              aria-label={t('programs.nameLabel')}
            />
          </label>
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {t('programs.activityLabel')}
            </p>
            <div className="flex flex-wrap gap-2">
              {activities.map((a) => (
                <ActivityChip
                  key={a.key}
                  activity={a}
                  selected={kind === a.key}
                  onClick={() => setKind(a.key)}
                />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              loading={busy}
              disabled={!name.trim()}
              onClick={() => void onCreate()}
            >
              {t('common.save')}
            </Button>
            <Button
              variant="outline"
              loading={busy}
              onClick={() => void onFromLastWorkout()}
            >
              <History className="h-4 w-4" />
              {t('programs.fromLastWorkout')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setCreating(false);
                setName('');
                setError(null);
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </section>
      )}

      {programs.length === 0 && !creating ? (
        <div className="flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-10 text-center">
          <ListChecks className="h-8 w-8 text-muted-foreground/60" aria-hidden />
          <div>
            <p className="text-sm font-medium">{t('programs.empty')}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('programs.emptyHint')}</p>
          </div>
        </div>
      ) : (
        <>
          {reordering && <ReorderBar onDone={() => setReordering(false)} />}
          <ul className="stagger space-y-2">
            {programs.map((p, index) => {
              const days = programDays.get(p.id) ?? [];
              return (
                <li key={p.id} className="rounded-xl bg-card py-3 pl-4 pr-2">
                  {renamingId === p.id ? (
                    <div className="flex flex-wrap gap-2 pr-2">
                      <Input
                        autoFocus
                        aria-label={t('programs.nameLabel')}
                        className="basis-full sm:flex-1 sm:basis-0"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void onConfirmRename(p.id);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                      />
                      <Button onClick={() => void onConfirmRename(p.id)}>{t('common.save')}</Button>
                      <Button variant="ghost" onClick={() => setRenamingId(null)}>
                        {t('common.cancel')}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
                      <Link
                        to={`/programs/${p.id}`}
                        className="min-w-0 flex-1 rounded-md ring-offset-background transition-all duration-150 hover:opacity-80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <p className="break-words font-display text-base font-semibold leading-snug">
                          {p.name}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {activities.find((a) => a.key === p.activity_kind)?.label ??
                            p.activity_kind}
                          {' · '}
                          {days.length > 0
                            ? `${t('programs.dayCount', { count: days.length })} · ${days.map((d) => d.name).join(', ')}`
                            : t('workout.summary.exercises', { count: exerciseCounts.get(p.id) ?? 0 })}
                        </p>
                      </Link>
                      {reordering ? (
                        <MoveButtons
                          name={p.name}
                          index={index}
                          count={programs.length}
                          onMove={(delta) => moveProgram(index, delta)}
                        />
                      ) : (
                        <>
                          <ActionMenu
                            name={p.name}
                            className="sm:order-last"
                            actions={[
                              {
                                label: t('programs.renameProgram'),
                                Icon: Pencil,
                                onSelect: () => {
                                  setRenamingId(p.id);
                                  setRenameDraft(p.name);
                                },
                              },
                              {
                                label: t('programs.duplicate'),
                                Icon: Copy,
                                onSelect: () => void onDuplicate(p.id),
                              },
                              ...(programs.length > 1
                                ? [
                                    {
                                      label: t('common.reorder'),
                                      Icon: ArrowUpDown,
                                      onSelect: () => setReordering(true),
                                    },
                                  ]
                                : []),
                              {
                                label: t('common.delete'),
                                Icon: Trash2,
                                onSelect: () => setToDelete(p),
                                destructive: true,
                              },
                            ]}
                          />
                          <Button
                            className="mr-2 basis-full sm:mr-0 sm:basis-auto"
                            aria-label={`${t('programs.start')}: ${p.name}`}
                            onClick={() => void onStart(p.id)}
                          >
                            <Play className="h-4 w-4" />
                            {t('programs.start')}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={toDelete != null}
        title={t('common.deleteNamed', { name: toDelete?.name })}
        description={t('programs.deleteConfirmDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (toDelete) void softDeleteProgram(toDelete.id);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
