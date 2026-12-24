import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { BottomSheet } from '@/components/ui/sheet';
import { Field, FieldGroup, Input, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { SuggestInput } from '@/components/ui/suggest-input';
import { Button } from '@/components/ui/button';
import { createExercise, updateExercise, listExercises, deleteExercise } from '@/lib/db/queries';
import { getMergeImpact, mergeExercises } from '@/lib/db/exerciseMerge';
import { ConfirmDialog } from '@/components/ui/dialog';
import { nameMatches } from '@/lib/domain/exerciseNames';
import type { DefaultUnit, Exercise, MovementType } from '@/lib/db/types';
import { TagInput } from './TagInput';

interface ExerciseFormSheetProps {
  open: boolean;
  onClose: () => void;
  /** undefined = δημιουργία· δοσμένη άσκηση = επεξεργασία (και builtin επιτρέπεται). */
  exercise?: Exercise;
  categorySuggestions: string[];
  onSaved?: (exercise: Exercise) => void;
}

const MOVEMENT_TYPES: MovementType[] = ['compound', 'isolation', 'skill'];
const DEFAULT_UNITS: DefaultUnit[] = ['kg', 'lb', 'sec', 'reps'];

interface FormState {
  name: string;
  category: string;
  movement_type: MovementType;
  equipment: string[];
  is_bodyweight: boolean;
  default_unit: DefaultUnit;
  notes: string;
}

function stateFromExercise(exercise: Exercise | undefined): FormState {
  return {
    name: exercise?.name ?? '',
    category: exercise?.category ?? '',
    movement_type: exercise?.movement_type ?? 'compound',
    equipment: exercise?.equipment ?? [],
    is_bodyweight: exercise?.is_bodyweight ?? false,
    default_unit: exercise?.default_unit ?? 'kg',
    notes: exercise?.notes ?? '',
  };
}

/**
 * Δημιουργία/επεξεργασία άσκησης. Δουλεύει και πάνω σε builtin ασκήσεις —
 * το bootstrap πλέον δεν τις ξαναγράφει, οπότε η επεξεργασία μένει.
 */
export function ExerciseFormSheet({
  open,
  onClose,
  exercise,
  categorySuggestions,
  onSaved,
}: ExerciseFormSheetProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState<FormState>(() => stateFromExercise(exercise));
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [mergeQuery, setMergeQuery] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [mergeImpact, setMergeImpact] = useState<number | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBlock, setDeleteBlock] = useState<'in_use' | 'builtin' | null>(null);
  const allExercises = useLiveQuery(() => listExercises(), [], []);

  // reset το φόρμα κάθε φορά που ανοίγει με νέα/άλλη άσκηση
  useEffect(() => {
    if (open) {
      setForm(stateFromExercise(exercise));
      setMergeQuery('');
      setMergeTargetId(null);
      setDeleteBlock(null);
    }
  }, [open, exercise]);

  const onDelete = async () => {
    if (!exercise) return;
    setBusy(true);
    try {
      const result = await deleteExercise(exercise.id);
      if (result.deleted) {
        onClose();
      } else {
        // Builtin ή άσκηση με ιστορικό: δεν σβήνουμε τίποτα, εξηγούμε γιατί.
        setDeleteBlock(result.reason);
      }
    } finally {
      setBusy(false);
    }
  };

  const mergeTarget = allExercises.find((e) => e.id === mergeTargetId) ?? null;
  const mergeMatches = allExercises
    .filter(
      (e) =>
        e.id !== exercise?.id &&
        !e.is_archived &&
        nameMatches(e.name, mergeQuery),
    )
    .slice(0, 6);

  const onMerge = async () => {
    if (!exercise || !mergeTargetId || busy) return;
    setBusy(true);
    try {
      await mergeExercises(exercise.id, mergeTargetId);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const patch = (p: Partial<FormState>) => setForm((f) => ({ ...f, ...p }));

  const onSave = async () => {
    const name = form.name.trim();
    if (!name || busy) return;
    const duplicate = allExercises.find(
      (e) => e.id !== exercise?.id && e.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      setSaveError(t('exercises.duplicateName', { name: duplicate.name }));
      return;
    }
    setSaveError(null);
    setBusy(true);
    try {
      const input = {
        name,
        category: form.category.trim() || 'other',
        movement_type: form.movement_type,
        equipment: form.equipment,
        is_weighted: !form.is_bodyweight || (exercise?.is_weighted ?? true),
        is_bodyweight: form.is_bodyweight,
        default_unit: form.default_unit,
        notes: form.notes.trim() || null,
      };
      if (exercise) {
        await updateExercise(exercise.id, input);
      } else {
        // Μια αρχειοθετημένη με το ίδιο όνομα γυρίζει με το ιστορικό της· τα στοιχεία από εδώ.
        const created = await createExercise(input);
        await updateExercise(created.id, input);
        onSaved?.({ ...created, ...input });
      }
      onClose();
    } catch {
      setSaveError(t('common.saveError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={exercise ? t('exercises.editTitle') : t('exercises.newTitle')}
    >
      <div className="space-y-4 px-4 pb-4">
        <Field label={t('exercises.form.name')}>
          <Input
            autoFocus
            value={form.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder={t('exercises.form.namePlaceholder')}
          />
        </Field>

        <SuggestInput
          label={t('exercises.form.category')}
          value={form.category}
          onChange={(category) => patch({ category })}
          suggestions={categorySuggestions}
          placeholder={t('exercises.form.categoryPlaceholder')}
        />

        <FieldGroup label={t('exercises.form.movementType')}>
          <Segmented
            label={t('exercises.form.movementType')}
            value={form.movement_type}
            options={MOVEMENT_TYPES.map((mt) => ({
              value: mt,
              label: t(`exercises.movementType.${mt}`),
            }))}
            onChange={(movement_type) => patch({ movement_type })}
          />
        </FieldGroup>

        <TagInput
          label={t('exercises.form.equipment')}
          value={form.equipment}
          onChange={(equipment) => patch({ equipment })}
          placeholder={t('exercises.form.equipmentPlaceholder')}
        />

        <FieldGroup label={t('exercises.form.load')}>
          <Segmented
            label={t('exercises.form.load')}
            value={form.is_bodyweight ? 'body' : 'weights'}
            options={[
              { value: 'weights', label: t('exercises.form.loadWeights') },
              { value: 'body', label: t('exercises.form.loadBody') },
            ]}
            onChange={(load) => patch({ is_bodyweight: load === 'body' })}
          />
          {form.is_bodyweight && (
            <p className="text-xs text-muted-foreground">{t('exercises.form.loadBodyHint')}</p>
          )}
        </FieldGroup>

        {/* Ελεύθερη μονάδα (μέτρα, θερμίδες, όροφοι…): οι έτοιμες είναι προτάσεις, όχι όρια. */}
        <SuggestInput
          label={t('exercises.form.defaultUnit')}
          value={form.default_unit}
          onChange={(default_unit) => patch({ default_unit })}
          suggestions={DEFAULT_UNITS}
          placeholder={t('exercises.form.unitPlaceholder')}
        />

        <Field label={t('exercises.form.notes')}>
          <Textarea
            value={form.notes}
            onChange={(e) => patch({ notes: e.target.value })}
            placeholder={t('exercises.form.notesPlaceholder')}
            rows={3}
          />
        </Field>

        {exercise && (
          <details className="rounded-lg border border-border/70">
            <summary className="cursor-pointer px-3 py-3 text-sm font-medium text-muted-foreground">
              {t('exercises.merge.title')}
            </summary>
            <div className="space-y-2 px-3 pb-3">
              <p className="text-xs leading-snug text-muted-foreground">
                {t('exercises.merge.hint')}
              </p>
              {mergeTarget ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-full border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium">
                      {mergeTarget.name}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => setMergeTargetId(null)}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                  {mergeImpact != null && mergeImpact > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t('exercises.merge.impact', { count: mergeImpact })}
                    </p>
                  )}
                  <Button
                    variant="destructive"
                    className="w-full"
                    disabled={busy}
                    onClick={() => void onMerge()}
                  >
                    {t('exercises.merge.confirm', { name: mergeTarget.name })}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Input
                    value={mergeQuery}
                    onChange={(e) => setMergeQuery(e.target.value)}
                    placeholder={t('exercises.merge.search')}
                  />
                  {mergeQuery.trim() !== '' && (
                    <ul className="max-h-40 divide-y divide-border/60 overflow-y-auto rounded-md bg-elevated">
                      {mergeMatches.map((e) => (
                        <li key={e.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setMergeTargetId(e.id);
                              setMergeImpact(null);
                              void getMergeImpact(exercise!.id, e.id).then((imp) =>
                                setMergeImpact(imp.total),
                              );
                            }}
                            className="w-full px-3 py-2 text-left text-sm transition-colors hover:bg-accent tap:min-h-11"
                          >
                            {e.name}
                          </button>
                        </li>
                      ))}
                      {mergeMatches.length === 0 && (
                        <li className="px-3 py-2 text-sm text-muted-foreground">
                          {t('workout.noResults')}
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </details>
        )}

        {saveError && (
          <p className="text-xs text-destructive" role="alert">
            {saveError}
          </p>
        )}

        {deleteBlock && (
          <p className="text-xs text-destructive" role="alert">
            {t(deleteBlock === 'builtin' ? 'exercises.deleteBlockedBuiltin' : 'exercises.deleteBlockedInUse')}
          </p>
        )}

        {/* Διαγραφή μόνο για ΔΙΚΕΣ ΣΟΥ ασκήσεις — οι builtin αρχειοθετούνται. */}
        {exercise && exercise.user_id !== null && (
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => setDeleteOpen(true)}
          >
            {t('exercises.deleteExercise')}
          </Button>
        )}

        <div className="flex gap-2 pt-1">
          <Button
            className="flex-1"
            loading={busy}
            disabled={!form.name.trim() || busy}
            onClick={() => void onSave()}
          >
            {t('common.save')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title={t('common.deleteNamed', { name: exercise?.name })}
        description={t('exercises.deleteConfirmDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          setDeleteOpen(false);
          void onDelete();
        }}
        onCancel={() => setDeleteOpen(false)}
      />
    </BottomSheet>
  );
}
