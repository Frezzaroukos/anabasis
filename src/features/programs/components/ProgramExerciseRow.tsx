import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { updateProgramExercise } from '@/lib/db/queries';
import type { Exercise, ProgramExercise, SetType } from '@/lib/db/types';
import { useAppSettings } from '@/hooks/useAppSettings';
import { toDisplayWeight, weightFromField } from '@/lib/units';
import { ActionMenu, type MenuAction } from '@/components/ui/ActionMenu';
import { Field, Input, Select } from '@/components/ui/input';

/**
 * Program-builder-only set types. Dropset and superset are excluded here
 * because they're misleading — to create a superset in a program, use
 * "Link with previous" to group exercises via group_key, not set_type.
 * For single-exercise modifiers, we show: normal, warmup, rest_pause, amrap, failure.
 */
const SET_TYPES: SetType[] = ['normal', 'warmup', 'rest_pause', 'amrap', 'failure'];

interface ProgramExerciseRowProps {
  item: ProgramExercise;
  exercise: Exercise;
  actions: MenuAction[];
}

/**
 * Μία επεξεργάσιμη γραμμή στόχου. Δουλεύει πάντα μέσω updateProgramExercise
 * — τα components ΔΕΝ αγγίζουν το db απευθείας. Τα αριθμητικά committάρονται
 * onBlur (όχι σε κάθε keystroke) για να μη γράφουμε στη Dexie συνέχεια.
 */
export function ProgramExerciseRow({ item, exercise, actions }: ProgramExerciseRowProps) {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const [sets, setSets] = useState(item.target_sets != null ? String(item.target_sets) : '');
  const [reps, setReps] = useState(item.target_reps != null ? String(item.target_reps) : '');
  const [weight, setWeight] = useState(
    item.target_weight_kg != null ? String(toDisplayWeight(item.target_weight_kg, unit)) : '',
  );
  const [hold, setHold] = useState(
    item.target_hold_seconds != null ? String(item.target_hold_seconds) : '',
  );
  const [notes, setNotes] = useState(item.notes ?? '');

  const showHold = exercise.default_unit === 'sec';
  const showWeight = exercise.is_weighted || exercise.is_bodyweight;

  const commitInt = (raw: string, field: 'target_sets' | 'target_reps' | 'target_hold_seconds') => {
    const trimmed = raw.trim();
    const n = trimmed === '' ? null : Math.round(Number(trimmed));
    void updateProgramExercise(item.id, { [field]: n != null && Number.isFinite(n) ? n : null });
  };
  const commitWeight = (raw: string) => {
    const trimmed = raw.trim();
    const n = trimmed === '' ? null : Number(trimmed);
    void updateProgramExercise(item.id, {
      target_weight_kg:
        n != null && Number.isFinite(n) ? weightFromField(n, unit, item.target_weight_kg) : null,
    });
  };
  const commitNotes = (raw: string) => {
    void updateProgramExercise(item.id, { notes: raw.trim() === '' ? null : raw });
  };

  return (
    <div className="space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-medium">{exercise.name}</h3>
        <ActionMenu name={exercise.name} actions={actions} className="-my-1 -mr-1" />
      </div>

      <div className="grid grid-cols-[1fr_1.3fr_1fr] gap-2">
        <Field label={t('programs.targetSets')}>
          <Input
            inputMode="numeric"
            type="number"
            min="1"
            step="1"
            value={sets}
            onChange={(e) => setSets(e.target.value)}
            onBlur={() => commitInt(sets, 'target_sets')}
            className="font-mono tabular-nums"
          />
        </Field>

        {showHold ? (
          <Field label={t('programs.targetHold')}>
            <Input
              inputMode="numeric"
              type="number"
              min="0"
              step="1"
              value={hold}
              onChange={(e) => setHold(e.target.value)}
              onBlur={() => commitInt(hold, 'target_hold_seconds')}
              className="font-mono tabular-nums"
            />
          </Field>
        ) : (
          <Field label={t('programs.targetReps')}>
            <Input
              inputMode="numeric"
              type="number"
              min="0"
              step="1"
              value={reps}
              onChange={(e) => setReps(e.target.value)}
              onBlur={() => commitInt(reps, 'target_reps')}
              className="font-mono tabular-nums"
            />
          </Field>
        )}

        {showWeight ? (
          <Field
            label={
              exercise.is_bodyweight
                ? `+ ${t(`common.${unit}`)}`
                : `${t('common.weight')} (${t(`common.${unit}`)})`
            }
          >
            <Input
              inputMode="decimal"
              type="number"
              min="0"
              step="0.5"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              onBlur={() => commitWeight(weight)}
              className="font-mono tabular-nums"
            />
          </Field>
        ) : (
          <div />
        )}
      </div>

      <div className="grid gap-2 min-[400px]:grid-cols-[2fr_3fr]">
        <Select
          value={item.set_type}
          onChange={(e) =>
            void updateProgramExercise(item.id, { set_type: e.target.value as SetType })
          }
          aria-label={t('programs.setTypeLabel')}
        >
          {/* Ό,τι τύπος είναι ήδη αποθηκευμένος μένει ορατός, κι ας μην προσφέρεται πια. */}
          {[...new Set([...SET_TYPES, item.set_type])].map((type) => (
            <option key={type} value={type}>
              {t(`setType.${type}`)}
            </option>
          ))}
        </Select>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => commitNotes(notes)}
          placeholder={t('programs.notesPlaceholder')}
          aria-label={t('programs.notes')}
        />
      </div>
    </div>
  );
}
