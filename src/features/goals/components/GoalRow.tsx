import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  CircleCheck,
  LineChart,
  Minus,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { MoveButtons } from '@/components/ui/reorder';
import type { GoalProgress } from '@/lib/db/goals';
import { addTrackerEntry } from '@/lib/db/trackers';
import type { Goal } from '@/lib/db/types';
import { useCountUp } from '@/hooks/useCountUp';
import { useAppSettings } from '@/hooks/useAppSettings';
import { toDisplayWeight } from '@/lib/units';
import { cn } from '@/lib/utils';
import { goalTitle } from '../goalTitle';
import { GoalProgramLink } from './GoalProgramLink';
import { GoalRing } from './GoalRing';
import { formatNumber } from '@/lib/number';

/**
 * Μία γραμμή στόχου. Ξεχωριστό component (όχι inline μέσα στο .map της
 * GoalsPage) για να μπορεί το useCountUp να «θυμάται» το προηγούμενο νούμερο
 * ανά στόχο — hooks μέσα σε .map callback θα έσπαγαν τη σειρά τους αν η
 * λίστα άλλαζε μήκος.
 */
export function GoalRow({
  progress,
  index,
  total,
  activityLabel,
  exerciseName,
  skillName,
  trackerName,
  reordering,
  onMove,
  onReorder,
  onEdit,
  onArchive,
  onDelete,
}: {
  progress: GoalProgress;
  index: number;
  total: number;
  activityLabel: (key: string | null) => string | null;
  exerciseName: (id: string | null) => string | null;
  skillName: (id: string | null | undefined) => string | null;
  trackerName: (id: string | null | undefined) => string | null;
  /** Η λίστα αλλάζει σειρά: βελάκια στη θέση του «⋯». */
  reordering: boolean;
  onMove: (index: number, delta: -1 | 1) => void;
  onReorder: () => void;
  onEdit: (goal: Goal) => void;
  onArchive: (id: string) => void;
  onDelete: (id: string, title: string) => void;
}) {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const weightUnit = settings?.weight_unit ?? 'kg';
  const p = progress;
  // Ολοκληρωμένος στόχος = επίτευξη → χρυσό, το ΜΟΝΟ χρώμα που δεν είναι primary.
  const completed = p.ratio >= 1;
  const decimals = Number.isInteger(p.current) ? 0 : 1;
  const displayCurrent = useCountUp(p.current, 450, decimals);

  // «Μόλις έγινε» pulse — ξεχωρίζει τη ΣΤΙΓΜΗ της επίτευξης από το μόνιμο
  // χρυσό state που ακολουθεί. Χωρίς αυτό ο στόχος περνάει σε completed
  // αθόρυβα, ίδιο dead feeling με ό,τι ζητήθηκε να διορθωθεί.
  const wasCompletedRef = useRef(completed);
  const [justCompleted, setJustCompleted] = useState(false);
  useEffect(() => {
    if (completed && !wasCompletedRef.current) {
      setJustCompleted(true);
      const timer = setTimeout(() => setJustCompleted(false), 600);
      wasCompletedRef.current = completed;
      return () => clearTimeout(timer);
    }
    wasCompletedRef.current = completed;
  }, [completed]);

  const isFrequencyGoal = p.goal.metric === 'sessions' && p.goal.period === 'week';
  // Αυτές οι μετρικές είναι βάρος σε kg: φαίνονται στη μονάδα του χρήστη.
  const isVolume = p.goal.metric === 'volume_kg';
  const isWeight = isVolume || p.goal.metric === 'top_weight';
  const amount = (value: number) =>
    formatNumber(
      isWeight ? toDisplayWeight(value, weightUnit, isVolume ? 'computed' : 'load') : value,
    );
  const title =
    p.goal.label ??
    goalTitle(t, p.goal, {
      activity: activityLabel(p.goal.activity_key),
      exercise: exerciseName(p.goal.exercise_id),
      skill: skillName(p.goal.skill_id),
      custom: trackerName(p.goal.custom_tracker_id),
      weightUnit,
    });
  const trackerId = p.goal.metric === 'custom' ? p.goal.custom_tracker_id : null;

  return (
    <li
      className={cn(
        'relative flex items-center gap-3 rounded-xl bg-card py-4 pl-4 pr-2 transition-colors',
        completed && 'ring-1 ring-gold/25',
      )}
    >
      <GoalRing ratio={p.ratio} completed={completed} />
      <div className="min-w-0 flex-1">
        <p className={cn('break-words text-sm font-medium', completed && 'text-gold-strong')}>
          {title}
        </p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <p className="font-mono text-xs tabular-nums text-muted-foreground">
            {amount(displayCurrent)} / {amount(p.target)} {isWeight ? weightUnit : p.unit}
          </p>
          {completed && (
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-0.5 rounded-full bg-gold/10 px-1.5 py-0.5 text-xs font-semibold text-gold-strong',
                justCompleted && 'animate-glow-pulse',
              )}
            >
              <CircleCheck className="h-3 w-3" aria-hidden />
              {t('goals.achieved')}
            </span>
          )}
        </div>
        {/* Ορόσημο («φτάσε 70 kg») δεν έχει διάστημα· οι «τελευταίες 7 μέρες» δεν έχουν προθεσμία. */}
        {p.goal.period !== 'all' && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {p.daysLeft == null
              ? t(`goals.anchorSpan.${p.goal.period}`)
              : p.daysLeft > 1
                ? t('goals.daysLeft', { count: p.daysLeft })
                : t('goals.lastDay')}
          </p>
        )}
        {/* Στόχος πάνω σε άσκηση ή skill: όλη η κάρτα οδηγεί στην πρόοδό του. */}
        {p.goal.exercise_id != null ? (
          <GoalLink to={`/progress?exerciseId=${p.goal.exercise_id}`}>{t('goals.viewProgress')}</GoalLink>
        ) : p.goal.skill_id != null ? (
          <GoalLink to={`/skills/${p.goal.skill_id}`}>{t('goals.viewSkill')}</GoalLink>
        ) : null}
        {/* Μετρητής χωρίς δική του καταγραφή: τον ανεβάζεις από εδώ. */}
        {trackerId && (
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              aria-label={t('goals.decrement')}
              disabled={p.current <= 0}
              onClick={() => void addTrackerEntry(trackerId, -1)}
              className={COUNTER}
            >
              <Minus className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={t('goals.increment')}
              onClick={() => void addTrackerEntry(trackerId, 1)}
              className={COUNTER}
            >
              <Plus className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}
        {/* Στόχος συχνότητας/εβδομάδα → πρόγραμμα(τα) με δικό τους weekly
            target, ίδιο εύρος αθλήματος (ή «όλα»). */}
        {isFrequencyGoal && <GoalProgramLink goal={p.goal} />}
      </div>
      <div className="relative">
        {reordering ? (
          <MoveButtons
            name={title}
            index={index}
            count={total}
            onMove={(delta) => onMove(index, delta)}
          />
        ) : (
          <ActionMenu
            name={title}
            actions={[
              { label: t('common.edit'), Icon: Pencil, onSelect: () => onEdit(p.goal) },
              ...(total > 1
                ? [{ label: t('common.reorder'), Icon: ArrowUpDown, onSelect: onReorder }]
                : []),
              {
                label: t(p.goal.is_archived ? 'goals.unarchive' : 'goals.archive'),
                Icon: p.goal.is_archived ? ArchiveRestore : Archive,
                onSelect: () => onArchive(p.goal.id),
              },
              {
                label: t('common.delete'),
                Icon: Trash2,
                onSelect: () => onDelete(p.goal.id, title),
                destructive: true,
              },
            ]}
          />
        )}
      </div>
    </li>
  );
}

const COUNTER =
  'relative flex h-11 w-11 items-center justify-center rounded-md bg-elevated text-muted-foreground transition-colors hover:text-foreground active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30';

/** Το `after` απλώνει την περιοχή αφής σε όλη την κάρτα· τα κουμπιά της μένουν από πάνω. */
function GoalLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="mt-1.5 inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-2 after:absolute after:inset-0 after:content-[''] hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <LineChart className="h-3 w-3" aria-hidden />
      {children}
    </Link>
  );
}
