import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, Copy, Link2, Pencil, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { queries } from '@/lib/db';
import { duplicateSet, groupForDropSet } from '@/lib/db/workoutHelpers';
import { restoreSet } from '@/lib/db/workoutRestore';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { useToast } from '@/components/ui/toast-context';
import { BUILTIN_SET_TYPES, type SetEntry, type SetType } from '@/lib/db/types';
import { useAppSettings } from '@/hooks/useAppSettings';
import { AddSetInline, type SetIntensity } from './AddSetInline';
import { formatSet, groupColorClass, isGroupedSetType } from '../utils';

interface SetRowProps {
  set: SetEntry;
  /** Η θέση του στην άσκηση: 1, 2, 3. */
  position: number;
  /** Άσκηση με το σώμα: τα κιλά είναι πρόσθετα. */
  bodyweight?: boolean;
  /** Άσκηση skill/isometric — δείχνει hold (δευτ) αντί για reps στο edit. */
  holdMode?: boolean;
  /** Ενεργοποιεί τη σύντομη λάμψη καταγραφής (true στο active workout, false στο history view). */
  animateCommit?: boolean;
  /** Προαιρετικό callback μετά από αντιγραφή σετ (π.χ. για ειδοποίηση PR). */
  onDuplicated?: (newPRCount: number) => void;
  /** Όταν δίνεται, εμφανίζεται ενέργεια «μετακίνηση σε άλλη άσκηση» (λάθος άσκηση). */
  onMoveToExercise?: () => void;
}

const DELETE_WIDTH = 88;
/** Κάτω από τόσα px το δάχτυλο δεν σέρνει, αγγίζει. */
const DRAG_START = 6;
/** Διάρκεια της accent pulse γύρω από τη γραμμή που μόλις καταγράφηκε. */
const COMMIT_GLOW_MS = 300;

/**
 * Ένα σετ σε μία γραμμή. Άγγιγμα πάνω του = επεξεργασία, το διπλό φύλλο = άλλο ένα
 * ίδιο, το «⋯» = τα υπόλοιπα. Το σύρσιμο αριστερά δείχνει τη διαγραφή.
 */
export function SetRow({
  set,
  position,
  bodyweight = false,
  holdMode = false,
  animateCommit = true,
  onDuplicated,
  onMoveToExercise,
}: SetRowProps) {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const { showToast } = useToast();
  const unit = settings?.weight_unit ?? 'kg';
  const [editing, setEditing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [drag, setDrag] = useState<{ startX: number; offset: number } | null>(null);
  const dragged = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [justCommitted, setJustCommitted] = useState(animateCommit);

  useEffect(() => {
    if (!animateCommit) return;
    const id = globalThis.setTimeout(() => setJustCommitted(false), COMMIT_GLOW_MS);
    return () => globalThis.clearTimeout(id);
  }, [animateCommit]);

  // Άγγιγμα οπουδήποτε αλλού κλείνει τη διαγραφή.
  useEffect(() => {
    if (!revealed) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setRevealed(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [revealed]);

  const rest = revealed ? -DELETE_WIDTH : 0;
  const offset = drag?.offset ?? rest;

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragged.current = false;
    setDrag({ startX: e.clientX, offset: rest });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > DRAG_START) dragged.current = true;
    if (dragged.current) {
      setDrag({ ...drag, offset: Math.min(0, Math.max(-DELETE_WIDTH, rest + dx)) });
    }
  };
  const onPointerEnd = () => {
    if (!drag) return;
    if (dragged.current) setRevealed(drag.offset < -DELETE_WIDTH / 2);
    setDrag(null);
  };
  const onTap = (e: React.MouseEvent) => {
    // detail 0 = πληκτρολόγιο: εκεί δεν υπάρχει σύρσιμο.
    if (e.detail !== 0 && dragged.current) return;
    if (revealed) setRevealed(false);
    else setEditing(true);
  };

  const onDelete = async () => {
    setRevealed(false);
    await queries.softDeleteSet(set.id);
    showToast({
      message: t('workout.setDeletedToast'),
      actionLabel: t('history.undo'),
      onAction: () => void restoreSet(set.id),
      durationMs: 6000,
    });
  };

  const onDuplicate = async () => {
    if (duplicating) return;
    setDuplicating(true);
    try {
      const res = await duplicateSet(set);
      onDuplicated?.(res.newPRs.length);
    } finally {
      setDuplicating(false);
    }
  };

  const onSaveEdit = async (
    weightKg: number | null,
    reps: number | null,
    holdSeconds: number | null,
    intensity: SetIntensity,
    restPauseReps: number[],
  ) => {
    await queries.updateSet(set.id, {
      weight_kg: weightKg,
      reps,
      rest_pause_reps: restPauseReps,
      hold_seconds: holdSeconds,
      rpe: intensity.rpe,
      rir: intensity.rir,
      tempo: intensity.tempo,
      notes: intensity.notes ?? null,
    });
    setEditing(false);
  };

  // Αλλαγή set_type σε ήδη καταγεγραμμένο σετ (π.χ. διόρθωση σε dropset εκ
  // των υστέρων) — commit άμεσα, δεν περιμένει το «Αποθήκευση» της φόρμας.
  const onChangeSetType = async (nextType: SetType) => {
    const newGroup = () =>
      nextType === 'dropset'
        ? groupForDropSet(set.workout_id, set.exercise_id, set.set_number)
        : crypto.randomUUID();
    await queries.updateSet(set.id, {
      set_type: nextType,
      ...(nextType === 'rest_pause' ? {} : { rest_pause_reps: [] }),
      group_id: isGroupedSetType(nextType) ? (set.group_id ?? (await newGroup())) : null,
    });
  };

  if (editing) {
    return (
      <div className="bg-elevated p-2">
        <AddSetInline
          // Παλιό σετ με βάρη που γράφτηκε χωρίς κιλά: διορθώνεται και χωρίς να τα θυμάσαι.
          bodyweight={bodyweight || set.weight_kg == null}
          holdMode={holdMode}
          unit={unit}
          initialWeight={set.weight_kg}
          initialReps={set.reps}
          initialHoldSeconds={set.hold_seconds}
          initialRestPauseReps={set.rest_pause_reps ?? []}
          initialRpe={set.rpe}
          initialRir={set.rir}
          initialTempo={set.tempo}
          initialNotes={set.notes}
          onSave={onSaveEdit}
          onCancel={() => setEditing(false)}
          saveLabelKey="workout.save"
          setType={set.set_type}
          onSetTypeChange={(nextType) => void onChangeSetType(nextType)}
        />
      </div>
    );
  }

  const value = formatSet(set, unit);
  const details = [
    set.rpe != null && `RPE ${set.rpe}`,
    set.rir != null && `RIR ${set.rir}`,
    set.tempo,
  ].filter(Boolean);
  // Το «max» είναι ήδη μέσα στην τιμή ενός AMRAP χωρίς αριθμό.
  const note = set.notes?.trim();
  const showNote =
    note && !(set.set_type === 'amrap' && set.reps == null && note.toLowerCase() === 'max');

  return (
    <div ref={containerRef} className="relative overflow-hidden">
      <button
        type="button"
        onClick={() => void onDelete()}
        // Για πληκτρολόγιο και αναγνώστες οθόνης η διαγραφή είναι στο «⋯».
        aria-hidden
        tabIndex={-1}
        className={cn(
          'absolute inset-y-0 right-0 flex w-[88px] flex-col items-center justify-center gap-0.5 bg-destructive text-xs font-medium text-destructive-foreground',
          offset === 0 && 'invisible',
        )}
      >
        <Trash2 className="h-4 w-4" />
        {t('common.delete')}
      </button>

      <div
        className={cn(
          'relative flex items-center bg-card pr-1 transition-transform',
          animateCommit && 'animate-set-commit',
          justCommitted && 'set-row-commit-glow',
          set.group_id && groupColorClass(set.group_id),
        )}
        style={{ transform: `translateX(${offset}px)`, transitionDuration: drag ? '0ms' : '180ms' }}
      >
        {justCommitted && (
          <style>{`
            @keyframes set-row-commit-glow {
              0% { box-shadow: 0 0 0 0 hsl(var(--primary) / 0); }
              30% { box-shadow: 0 0 14px 1px hsl(var(--primary) / 0.45); }
              100% { box-shadow: 0 0 0 0 hsl(var(--primary) / 0); }
            }
            .set-row-commit-glow { animation: set-row-commit-glow ${COMMIT_GLOW_MS}ms ease-out; }
            @media (prefers-reduced-motion: reduce) {
              .set-row-commit-glow { animation: none; }
            }
          `}</style>
        )}
        <button
          type="button"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onClick={onTap}
          className="min-w-0 flex-1 touch-pan-y select-none px-3 py-2 text-left transition-colors hover:bg-elevated focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring tap:min-h-12"
        >
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
            <span className="w-6 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
              #{position}
            </span>{' '}
            <span className="font-mono font-semibold tabular-nums">{value}</span>{' '}
            {details.length > 0 && (
              <span className="font-mono text-xs text-muted-foreground">{details.join(' · ')}</span>
            )}{' '}
            {set.set_type !== 'normal' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-elevated px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {set.group_id && <Link2 className="h-3 w-3" aria-hidden />}
                {(BUILTIN_SET_TYPES as readonly string[]).includes(set.set_type)
                  ? t(`setType.${set.set_type}`)
                  : set.set_type}
              </span>
            )}
          </span>
          {/* Τα κενά ανάμεσα χωρίζουν τις λέξεις και στους αναγνώστες οθόνης. */}{' '}
          {showNote && (
            <span className="mt-0.5 block break-words pl-[34px] text-xs text-muted-foreground">
              {note}
            </span>
          )}{' '}
          <span className="sr-only">{t('common.edit')}</span>
        </button>

        <button
          type="button"
          disabled={duplicating}
          onClick={() => void onDuplicate()}
          aria-label={t('workout.duplicateSet')}
          title={t('workout.duplicateSet')}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring tap:h-11 tap:w-11"
        >
          <Copy className="h-4 w-4" aria-hidden />
        </button>
        <ActionMenu
          name={t('workout.setName', { number: position, value })}
          className="h-10 w-10 tap:h-11 tap:w-11"
          actions={[
            { label: t('common.edit'), Icon: Pencil, onSelect: () => setEditing(true) },
            ...(onMoveToExercise
              ? [{ label: t('workout.moveSet'), Icon: ArrowLeftRight, onSelect: onMoveToExercise }]
              : []),
            {
              label: t('common.delete'),
              Icon: Trash2,
              onSelect: () => void onDelete(),
              destructive: true,
            },
          ]}
        />
      </div>
    </div>
  );
}
