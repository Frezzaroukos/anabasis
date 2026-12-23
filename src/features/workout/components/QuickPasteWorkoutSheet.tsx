import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, ClipboardPaste } from 'lucide-react';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useExercises } from '@/hooks/useExercises';
import { useAppSettings } from '@/hooks/useAppSettings';
import { localDay } from '@/lib/db/queries';
import { savePastedWorkout, type SavePastedWorkoutResult } from '@/lib/db/workoutHelpers';
import { findByName } from '@/lib/domain/exerciseNames';
import { formatWeight } from '@/lib/units';
import { cn } from '@/lib/utils';
import {
  parseWorkoutNoteSessions,
  readSets,
  type ParsedWorkoutLine,
  type ParsedWorkoutSession,
} from '../parseWorkoutNotes';
import { loadPasteMemory, rememberPasteMatch } from '../pasteMemory';

const CREATE_SENTINEL = '__create__';

interface QuickPasteWorkoutSheetProps {
  open: boolean;
  onClose: () => void;
  /** Αν δοθεί, προσθέτει τα σετ σε αυτή την προπόνηση. Αλλιώς φτιάχνει νέα προπόνηση. */
  workoutId?: string;
  /** Προεπιλεγμένη ημερομηνία YYYY-MM-DD όταν δημιουργείται νέα προπόνηση (από Calendar). */
  initialDate?: string;
  onSaved?: (result: SavePastedWorkoutResult) => void;
}

export function QuickPasteWorkoutSheet({
  open,
  onClose,
  workoutId,
  initialDate,
  onSaved,
}: QuickPasteWorkoutSheetProps) {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const exercisesQuery = useExercises();
  const exercises = useMemo(() => exercisesQuery ?? [], [exercisesQuery]);
  const today = localDay();

  const [text, setText] = useState('');
  const [date, setDate] = useState(initialDate ?? today);
  const [dateTouched, setDateTouched] = useState(false);
  // `null` = δεν το άλλαξες· ισχύει ό,τι έγραφε δίπλα η ημερομηνία («27/11 Push day»).
  const [workoutName, setWorkoutName] = useState<string | null>(null);
  const [sessionDates, setSessionDates] = useState<Record<string, string>>({});
  const [sessionNames, setSessionNames] = useState<Record<string, string>>({});
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  // Inline διόρθωση αριθμών ανά γραμμή (κείμενο σετ, π.χ. «80kg 5+4+3»).
  const [setsEdits, setSetsEdits] = useState<Record<string, string>>({});
  const [memory, setMemory] = useState(loadPasteMemory);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDate(initialDate ?? localDay());
    setDateTouched(false);
    setError(false);
    setMemory(loadPasteMemory());
  }, [open, initialDate]);

  const baseSessions = useMemo(
    () => parseWorkoutNoteSessions(text, exercises, unit, memory, date),
    [text, exercises, unit, memory, date],
  );

  // Αν επικολλήθηκε ΜΙΑ προπόνηση με επικεφαλίδα ημερομηνίας, συμπλήρωσε αυτόματα το πεδίο ημερομηνίας.
  useEffect(() => {
    if (workoutId || dateTouched) return;
    if (baseSessions.length === 1 && baseSessions[0]?.dateHeader) {
      const detected = baseSessions[0].dateHeader.date;
      if (detected <= today) setDate(detected);
    }
  }, [baseSessions, workoutId, dateTouched, today]);

  const baseLines = useMemo(
    () => baseSessions.flatMap((s) => s.lines),
    [baseSessions],
  );

  const isMultiSession = !workoutId && baseSessions.length > 1;
  const nameOf = (session: ParsedWorkoutSession | undefined, typed: string | null | undefined) =>
    typed ?? session?.dateHeader?.title ?? '';

  // Η «ισχύουσα» εικόνα κάθε γραμμής: άσκηση (αυτόματη ή διορθωμένη) + σετ
  // ξαναδιαβασμένα για ΑΥΤΗΝ την άσκηση (π.χ. hold ⇒ δευτερόλεπτα) + inline edit.
  const applyLineEdits = useMemo(
    () => (line: ParsedWorkoutLine): ParsedWorkoutLine => {
      const chosen = overrides[line.id];
      const exId = chosen === CREATE_SENTINEL ? null : (chosen ?? line.matchedExerciseId);
      const ex = exId ? (exercises.find((e) => e.id === exId) ?? null) : null;
      const edited = setsEdits[line.id];
      if (chosen === undefined && edited === undefined) return line;
      const setsText = edited ?? line.setsText;
      return {
        ...line,
        setsText,
        ...readSets(setsText, ex, line.rawName, unit, line.startsAsDrop),
      };
    },
    [overrides, setsEdits, exercises, unit],
  );

  const parsedSessions: ParsedWorkoutSession[] = useMemo(
    () =>
      baseSessions.map((session) => ({
        ...session,
        date: isMultiSession ? (sessionDates[session.id] ?? session.date) : date,
        lines: session.lines.map(applyLineEdits),
      })),
    [baseSessions, applyLineEdits, isMultiSession, sessionDates, date],
  );

  const parsedLines = useMemo(
    () => parsedSessions.flatMap((s) => s.lines),
    [parsedSessions],
  );

  const selectedLines = useMemo(
    () => parsedLines.filter((l) => !excluded.has(l.id) && l.sets.length > 0),
    [parsedLines, excluded],
  );

  const activeSessionCount = useMemo(
    () =>
      parsedSessions.filter((s) =>
        s.lines.some((l) => !excluded.has(l.id) && l.sets.length > 0),
      ).length,
    [parsedSessions, excluded],
  );

  const totalSets = useMemo(
    () => selectedLines.reduce((sum, l) => sum + l.sets.length, 0),
    [selectedLines],
  );

  const toggleLine = (id: string) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resetAndClose = () => {
    setText('');
    setWorkoutName(null);
    setDateTouched(false);
    setSessionDates({});
    setSessionNames({});
    setOverrides({});
    setSetsEdits({});
    setExcluded(new Set());
    setError(false);
    onClose();
  };

  const exerciseIdOf = (line: ParsedWorkoutLine) => {
    const chosen = overrides[line.id];
    return chosen === CREATE_SENTINEL ? null : (chosen ?? line.matchedExerciseId);
  };
  /** Ό,τι έγραφες δίπλα στα σετ και δεν είναι σετ: πιάσιμο, διάλειμμα, ρυθμός. */
  const noteOf = (line: ParsedWorkoutLine) =>
    [exerciseIdOf(line) && line.noteHint, line.remarks].filter(Boolean).join(' · ') || null;

  const toSaveInput = (lines: ParsedWorkoutLine[]) =>
    lines.map((line) => ({
      exerciseId: exerciseIdOf(line),
      newExerciseName: line.writtenName,
      hold: line.isHold,
      sets: line.sets,
      noteHint: noteOf(line),
    }));

  const onSubmit = async () => {
    if (saving || selectedLines.length === 0) return;
    setSaving(true);
    setError(false);
    try {
      let finalRes: SavePastedWorkoutResult | null = null;
      if (isMultiSession) {
        let totalAdded = 0;
        let totalCreated = 0;
        for (const session of parsedSessions) {
          const sessionLines = session.lines.filter(
            (l) => !excluded.has(l.id) && l.sets.length > 0,
          );
          if (sessionLines.length === 0) continue;
          const res = await savePastedWorkout({
            date: session.date,
            workoutType: nameOf(session, sessionNames[session.id]).trim() || null,
            lines: toSaveInput(sessionLines),
            completeNewWorkout: true,
          });
          totalAdded += res.setsAdded;
          totalCreated += res.exercisesCreated;
          finalRes = {
            workoutId: res.workoutId,
            setsAdded: totalAdded,
            exercisesCreated: totalCreated,
          };
        }
      } else {
        finalRes = await savePastedWorkout({
          workoutId,
          date: workoutId ? undefined : date,
          workoutType: workoutId ? undefined : nameOf(parsedSessions[0], workoutName).trim() || null,
          lines: toSaveInput(selectedLines),
          completeNewWorkout: true,
        });
      }

      // Καλούμε πρώτα onSaved ώστε αν ο caller ακούει popstate για navigation,
      // να προλάβει το history.back() που πυροδοτεί το resetAndClose().
      // Θυμήσου τις διορθώσεις του χρήστη για το επόμενο paste.
      for (const line of selectedLines) {
        const chosen = overrides[line.id];
        const original = baseLines.find((b) => b.id === line.id)?.matchedExerciseId ?? null;
        if (chosen && chosen !== CREATE_SENTINEL && chosen !== original) {
          rememberPasteMatch(line.rawName, chosen);
        }
      }
      if (finalRes) onSaved?.(finalRes);
      resetAndClose();
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const renderDateWarnings = (session: ParsedWorkoutSession) => {
    const warnings = session.dateHeader?.warnings ?? [];
    if (warnings.length === 0) return null;
    return (
      <div className="space-y-1">
        {warnings.map((w, i) => (
          <p key={i} className="flex items-center gap-1.5 text-xs text-amber-500">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {w.kind === 'year_typo'
              ? t('workout.pasteNotesDateTypo', { rawYear: w.rawYear, fixedYear: w.fixedYear })
              : t('workout.pasteNotesWeekdayMismatch')}
          </p>
        ))}
      </div>
    );
  };

  const renderLineItem = (line: ParsedWorkoutLine) => {
    const isExcluded = excluded.has(line.id);
    const selectedValue =
      overrides[line.id] ?? line.matchedExerciseId ?? CREATE_SENTINEL;
    return (
      <li
        key={line.id}
        className={cn(
          'space-y-2 p-3 transition-opacity',
          isExcluded && 'opacity-45',
          (line.hasSuspectValues || line.secondsAsReps) && !isExcluded && 'bg-amber-500/5',
        )}
      >
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!isExcluded}
            onChange={() => toggleLine(line.id)}
            className="h-5 w-5 shrink-0 accent-primary"
            aria-label={line.rawName}
          />
          <select
            value={selectedValue}
            onChange={(e) =>
              setOverrides((cur) => ({ ...cur, [line.id]: e.target.value }))
            }
            aria-label={t('workout.pasteNotesMatchExercise')}
            className="h-9 min-w-0 flex-1 truncate rounded-md border border-border bg-elevated px-2 text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            {(line.matchedExerciseId === null || !findByName(exercises, line.writtenName)) && (
              <option value={CREATE_SENTINEL}>
                {t('workout.pasteNotesCreateNew', { name: line.writtenName })}
              </option>
            )}
            {exercises.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5 pl-7">
          {line.sets.map((s, idx) => {
            const load =
              s.weightKg != null
                ? formatWeight(s.weightKg, unit, { withUnit: true })
                : 'BW';
            const isDrop = s.setType === 'dropset';
            const isAmrap = s.setType === 'amrap';
            const isFail = s.setType === 'failure';
            const reps =
              s.reps != null
                ? `${s.reps}${line.isHold ? 's' : ''}`
                : isFail
                  ? 'fail'
                  : 'max';
            return (
              <span
                key={idx}
                title={s.notes ?? undefined}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs tabular-nums',
                  isFail
                    ? 'border border-destructive/40 bg-destructive/10 text-foreground'
                    : isDrop
                      ? 'border border-amber-500/40 bg-amber-500/10 text-foreground'
                      : isAmrap
                        ? 'border border-primary/40 bg-primary/10 text-foreground'
                        : 'bg-muted/60 text-foreground',
                )}
              >
                {line.isHold ? reps : `${load} × ${reps}`}
                {isDrop && (
                  <span className="font-sans text-[10px] font-semibold uppercase text-amber-500">
                    drop
                  </span>
                )}
                {isAmrap && (
                  <span className="font-sans text-[10px] font-semibold uppercase text-primary">
                    amrap
                  </span>
                )}
                {isFail && (
                  <span className="font-sans text-[10px] font-semibold uppercase text-destructive">
                    fail
                  </span>
                )}
              </span>
            );
          })}
        </div>

        <label className="flex flex-col gap-1 pl-7">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {t('workout.pasteNotesEditSets')}
          </span>
          <Input
            value={line.setsText}
            onChange={(e) =>
              setSetsEdits((cur) => ({ ...cur, [line.id]: e.target.value }))
            }
            aria-label={t('workout.pasteNotesEditSets')}
            className="h-9 font-mono text-sm tabular-nums"
          />
        </label>

        {line.unreadable ? (
          <p className="flex items-center gap-1.5 pl-7 text-xs text-destructive" role="alert">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {t('workout.pasteNotesUnreadable')}
          </p>
        ) : line.secondsAsReps ? (
          <p className="flex items-center gap-1.5 pl-7 text-xs text-amber-500">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {t('workout.pasteNotesSecondsAsReps')}
          </p>
        ) : line.hasSuspectValues ? (
          <p className="flex items-center gap-1.5 pl-7 text-xs text-amber-500">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {t('workout.pasteNotesSuspect')}
          </p>
        ) : line.confidence === 'fuzzy' && overrides[line.id] === undefined ? (
          <p className="pl-7 text-xs text-muted-foreground">
            {t('workout.pasteNotesFuzzy')}
          </p>
        ) : null}
        {noteOf(line) && (
          <p className="pl-7 text-xs text-muted-foreground">
            {t('workout.pasteNotesKeepsNote', { note: noteOf(line) })}
          </p>
        )}
      </li>
    );
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={t('workout.pasteNotesTitle')}>
      <div className="space-y-4 px-4 pb-6">
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t('workout.pasteNotesHint')}
        </p>

        {!workoutId && !isMultiSession && (
          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs uppercase tracking-wide text-muted-foreground">
                  {t('history.workoutDate')}
                </span>
                <input
                  type="date"
                  value={date}
                  max={today}
                  onChange={(e) => {
                    setDateTouched(true);
                    setDate(e.target.value || today);
                  }}
                  className="h-10 w-full rounded-md bg-elevated px-3 font-mono text-sm tabular-nums transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs uppercase tracking-wide text-muted-foreground">
                  {t('workout.pasteNotesWorkoutName')}
                </span>
                <Input
                  value={nameOf(parsedSessions[0], workoutName)}
                  onChange={(e) => setWorkoutName(e.target.value)}
                  placeholder={t('workout.typePlaceholder')}
                  className="h-10 text-sm"
                />
              </label>
            </div>
            {parsedSessions.length === 1 && renderDateWarnings(parsedSessions[0]!)}
          </div>
        )}

        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('workout.pasteNotesPlaceholder')}
          rows={6}
          aria-label={t('workout.pasteNotes')}
          className="min-h-[9rem] w-full resize-y rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-base leading-relaxed focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
        />

        {parsedLines.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-4 text-xs text-muted-foreground">
            <ClipboardPaste className="h-4 w-4 shrink-0" aria-hidden />
            <span>{t('workout.pasteNotesEmpty')}</span>
          </div>
        ) : isMultiSession ? (
          <div className="max-h-96 space-y-3 overflow-y-auto">
            {parsedSessions.map((session) => (
              <div
                key={session.id}
                className="overflow-hidden rounded-lg border border-border/70 bg-card"
              >
                <div className="space-y-2 border-b border-border/60 bg-elevated/60 p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {session.dateHeader?.rawHeader ?? t('history.workoutDate')}
                      </span>
                      <input
                        type="date"
                        value={session.date}
                        max={today}
                        onChange={(e) =>
                          setSessionDates((cur) => ({
                            ...cur,
                            [session.id]: e.target.value || session.date,
                          }))
                        }
                        aria-label={t('history.workoutDate')}
                        className="h-9 w-full rounded-md border border-border bg-background px-2.5 font-mono text-sm tabular-nums focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {t('workout.pasteNotesWorkoutName')}
                      </span>
                      <Input
                        value={nameOf(session, sessionNames[session.id])}
                        onChange={(e) =>
                          setSessionNames((cur) => ({
                            ...cur,
                            [session.id]: e.target.value,
                          }))
                        }
                        placeholder={t('workout.typePlaceholder')}
                        className="h-9 text-sm"
                      />
                    </label>
                  </div>
                  {renderDateWarnings(session)}
                </div>
                <ul className="divide-y divide-border/60">
                  {session.lines.map(renderLineItem)}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/70 bg-card">
            {parsedLines.map(renderLineItem)}
          </ul>
        )}

        {error && (
          <p className="text-xs text-destructive" role="alert">
            {t('common.saveError')}
          </p>
        )}

        <div className="sticky bottom-0 -mx-4 border-t border-border/60 bg-card/95 px-4 pt-3 pb-1 backdrop-blur">
          <Button
            className="w-full"
            loading={saving}
            disabled={selectedLines.length === 0 || saving}
            onClick={() => void onSubmit()}
          >
            <Check className="h-4 w-4" />
            {isMultiSession
              ? t('workout.pasteNotesSaveMulti', {
                  workouts: activeSessionCount,
                  sets: totalSets,
                })
              : t('workout.pasteNotesSave', {
                  sets: totalSets,
                  exercises: selectedLines.length,
                })}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
