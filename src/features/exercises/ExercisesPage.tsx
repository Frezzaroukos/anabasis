import { useMemo, useState, type ComponentProps } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, ArchiveRestore, Dumbbell, Pencil, Plus, Search, Sparkles, Trophy } from 'lucide-react';
import {
  getAllSkillProgress,
  getExerciseSummaries,
  getSkillStepStats,
  listAllExercises,
  listExerciseCategories,
  listSkills,
  setExerciseArchived,
  setSkillArchived,
} from '@/lib/db/queries';
import type { Exercise } from '@/lib/db/types';
import { BUILTIN_SKILL_CATEGORIES } from '@/lib/db/types';
import { getCurrentUserId } from '@/lib/db/session';
import { nameMatches } from '@/lib/domain/exerciseNames';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/loading-state';
import { CategoryIcon } from '@/components/CategoryIcon';
import { Input, Select } from '@/components/ui/input';
import { SkillCreateForm } from '@/features/skills/components/SkillCreateForm';
import { SkillRow } from '@/features/skills/components/SkillRow';
import { ExerciseFormSheet } from './components/ExerciseFormSheet';
import { DuplicateSuggestions } from './components/DuplicateSuggestions';
import {
  LIBRARY_SORTS,
  LIBRARY_VIEWS,
  arrangeLibrary,
  inLibraryView,
  libraryCategory,
  type LibraryItem,
  type LibrarySort,
  type LibraryView,
} from './utils';
import { cn } from '@/lib/utils';

/**
 * Η βιβλιοθήκη ασκήσεων — ενοποιημένη με τα skills (οργανωτικό merge,
 * ARCHITECTURE-V4 §4). Ίδια section ανά κατηγορία, ίδια αναζήτηση/φίλτρα·
 * το skill ξεχωρίζει οπτικά (SkillMark + rung stack) αντί για extra badge.
 * Tap άσκηση → η πρόοδός της (chart)· tap skill → η σκάλα του.
 */
export function ExercisesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const allExercisesQuery = useLiveQuery(() => listAllExercises());
  const allExercises = useMemo(() => allExercisesQuery ?? [], [allExercisesQuery]);
  const exerciseCategories = useLiveQuery(() => listExerciseCategories(), [], []);
  const summaries = useLiveQuery(
    () => getExerciseSummaries(),
    [],
    new Map<string, { lastTrainedAt: string | null; hasPR: boolean; setCount: number }>(),
  );
  const skills = useLiveQuery(() => listSkills(true), [], []);
  const skillProgress = useLiveQuery(() => getAllSkillProgress(), [], new Map());
  const stepStats = useLiveQuery(
    () => getSkillStepStats(),
    [],
    new Map<string, { total: number; done: number }>(),
  );

  const [view, setView] = useState<LibraryView>('all');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<LibrarySort>('name');
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingExercise, setEditingExercise] = useState<Exercise | undefined>(undefined);
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [savedExerciseId, setSavedExerciseId] = useState<string | null>(null);

  const userId = getCurrentUserId();
  const q = query.trim();

  const library = useMemo<LibraryItem[]>(
    () => [
      ...allExercises.map((exercise) => ({ kind: 'exercise' as const, exercise })),
      ...skills.map((skill) => ({ kind: 'skill' as const, skill })),
    ],
    [allExercises, skills],
  );
  const categories = useMemo(() => [...new Set(library.map(libraryCategory))].sort(), [library]);

  const groups = useMemo(() => {
    const shown = library.filter((item) => {
      const row = item.kind === 'exercise' ? item.exercise : item.skill;
      const used =
        item.kind === 'exercise'
          ? (summaries.get(row.id)?.setCount ?? 0) > 0
          : (stepStats.get(row.id)?.done ?? 0) > 0;
      return (
        inLibraryView(row, view, { userId, used }) &&
        (category === '' || libraryCategory(item) === category) &&
        nameMatches(row.name, q)
      );
    });
    return arrangeLibrary(shown, sort, (id) => summaries.get(id));
  }, [library, summaries, stepStats, view, category, sort, userId, q]);

  const skillCategorySuggestions = useMemo(() => {
    const set = new Set<string>(BUILTIN_SKILL_CATEGORIES);
    for (const s of skills) set.add(s.category);
    return [...set];
  }, [skills]);

  const activeCount =
    allExercises.filter((e) => !e.is_archived).length + skills.filter((s) => !s.is_archived).length;
  const masteredCount = [...skillProgress.values()].filter((p) => p.status === 'mastered').length;

  if (allExercisesQuery === undefined) {
    return <LoadingState label={t('common.loading')} />;
  }

  const openCreate = () => {
    setEditingExercise(undefined);
    setFormOpen(true);
  };

  const openEdit = (ex: Exercise) => {
    setEditingExercise(ex);
    setFormOpen(true);
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">{t('exercises.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <span className="font-mono tabular-nums">{activeCount}</span> {t('exercises.available')}
            {masteredCount > 0 && (
              <>
                {' · '}
                <span className="font-mono tabular-nums text-gold-strong">{masteredCount} ★</span>
              </>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setCreatingSkill(true)}>
            <Sparkles className="h-4 w-4" />
            {t('skills.newSkill')}
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            {t('exercises.new')}
          </Button>
        </div>
      </header>

      {creatingSkill && (
        <SkillCreateForm
          categorySuggestions={skillCategorySuggestions}
          onCreated={(s) => {
            setCreatingSkill(false);
            // Ευθεία στη σκάλα — το επόμενο βήμα είναι πάντα να προσθέσεις steps.
            navigate(`/skills/${s.id}`);
          }}
          onCancel={() => setCreatingSkill(false)}
        />
      )}

      <DuplicateSuggestions />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('exercises.search')}
          className="pl-9"
          aria-label={t('exercises.search')}
        />
      </div>

      <div className="flex gap-2 sm:grid sm:grid-cols-3">
        <Filter
          label={t('exercises.show')}
          value={view}
          onChange={(e) => setView(e.target.value as LibraryView)}
        >
          {LIBRARY_VIEWS.map((v) => (
            <option key={v} value={v}>
              {t(`exercises.view.${v}`)}
            </option>
          ))}
        </Filter>
        <Filter
          label={t('exercises.form.category')}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">{t('exercises.view.all')}</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {t(`workout.category.${c}`, { defaultValue: c })}
            </option>
          ))}
        </Filter>
        <Filter
          label={t('exercises.sort.label')}
          value={sort}
          onChange={(e) => setSort(e.target.value as LibrarySort)}
        >
          {LIBRARY_SORTS.map((key) => (
            <option key={key} value={key}>
              {t(`exercises.sort.${key}`)}
            </option>
          ))}
        </Filter>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={Dumbbell}
          title={t(view === 'archived' ? 'exercises.emptyArchived' : 'exercises.empty')}
          action={
            view !== 'archived' && (
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                {t('exercises.new')}
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-2">
          {groups.map(({ category: heading, items }) => (
            <section key={heading ?? 'all'}>
              {heading != null && (
                <h2 className="px-1 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  {t(`workout.category.${heading}`, { defaultValue: heading })}
                </h2>
              )}
              <ul className="divide-y divide-border/60 rounded-lg bg-card">
                {items.map((item) =>
                  item.kind === 'skill' ? (
                    <SkillRow
                      key={`skill-${item.skill.id}`}
                      skill={item.skill}
                      mastered={skillProgress.get(item.skill.id)?.status === 'mastered'}
                      total={stepStats.get(item.skill.id)?.total ?? 0}
                      done={stepStats.get(item.skill.id)?.done ?? 0}
                      onToggleArchive={() =>
                        void setSkillArchived(item.skill.id, !item.skill.is_archived)
                      }
                    />
                  ) : (
                    <ExerciseRow
                      key={`exercise-${item.exercise.id}`}
                      exercise={item.exercise}
                      summary={summaries.get(item.exercise.id)}
                      highlighted={savedExerciseId === item.exercise.id}
                      onEdit={() => openEdit(item.exercise)}
                    />
                  ),
                )}
              </ul>
            </section>
          ))}
        </div>
      )}

      <ExerciseFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        exercise={editingExercise}
        categorySuggestions={exerciseCategories}
        onSaved={(ex) => {
          setQuery('');
          setView('all');
          setCategory('');
          setSavedExerciseId(ex.id);
        }}
      />
    </div>
  );
}

/** Στο κινητό κάθε φίλτρο παίρνει χώρο ανάλογα με το κείμενό του, αλλιώς κοβόταν η επιλογή. */
function Filter({ label, ...select }: ComponentProps<typeof Select> & { label: string }) {
  return (
    <label className="min-w-[5.5rem] flex-auto space-y-1 text-xs text-muted-foreground sm:min-w-0">
      <span className="block truncate">{label}</span>
      <Select
        aria-label={label}
        className="[field-sizing:content] max-sm:bg-[position:right_0.375rem_center] max-sm:pl-2.5 max-sm:pr-6.5"
        {...select}
      />
    </label>
  );
}

/** Το όνομα ανοίγει την πρόοδο της άσκησης· επεξεργασία και αρχείο στο «⋯». */
function ExerciseRow({
  exercise,
  summary,
  highlighted,
  onEdit,
}: {
  exercise: Exercise;
  summary: { hasPR: boolean; setCount: number } | undefined;
  highlighted: boolean;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const setCount = summary?.setCount ?? 0;
  const details = [
    exercise.user_id !== null && t('exercises.custom'),
    t(`exercises.movementType.${exercise.movement_type}`),
    ...exercise.equipment,
    setCount > 0 && t('exercises.usageCount', { count: setCount }),
  ].filter(Boolean);

  return (
    <li
      className={cn(
        'flex items-center gap-1 py-1.5 pl-4 pr-1.5 transition-colors hover:bg-elevated',
        exercise.is_archived && 'opacity-60',
        highlighted && 'bg-primary/5',
      )}
    >
      <Link
        to={`/exercises/${exercise.id}`}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CategoryIcon category={exercise.category} />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium">
            {exercise.name}
            {summary?.hasPR && (
              <Trophy
                className="ml-1.5 inline h-3.5 w-3.5 align-[-0.15em] text-gold-strong"
                aria-hidden
              />
            )}
          </span>
          <span className="block text-xs text-muted-foreground">{details.join(' · ')}</span>
        </span>
      </Link>
      <ActionMenu
        name={exercise.name}
        actions={[
          { label: t('exercises.editTitle'), Icon: Pencil, onSelect: onEdit },
          {
            label: t(exercise.is_archived ? 'exercises.unarchive' : 'exercises.archive'),
            Icon: exercise.is_archived ? ArchiveRestore : Archive,
            onSelect: () => void setExerciseArchived(exercise.id, !exercise.is_archived),
          },
        ]}
      />
    </li>
  );
}
