import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus } from 'lucide-react';
import {
  getAllSkillProgress,
  getSkillStepStats,
  listSkills,
  setSkillArchived,
} from '@/lib/db/queries';
import { BUILTIN_SKILL_CATEGORIES } from '@/lib/db/types';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/Logo';
import { SkillCreateForm } from './components/SkillCreateForm';
import { SkillRow } from './components/SkillRow';
import { StepSuggestions } from './components/StepSuggestions';

export function SkillsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const skills = useLiveQuery(
    () => listSkills(true),
    [],
    [],
  );
  const progress = useLiveQuery(() => getAllSkillProgress(), [], new Map());
  // Πρόοδος ανά skill στη λίστα, ώστε να τη βλέπεις χωρίς να ανοίξεις το skill.
  // Scoped query: τα raw db.* reads εδώ έδειχναν τα done-counts ΟΛΩΝ των
  // προφίλ μπλεγμένα — δύο προφίλ στο ίδιο seeded skill μοιράζονταν πρόοδο.
  const stepStats = useLiveQuery(
    () => getSkillStepStats(),
    [],
    new Map<string, { total: number; done: number }>(),
  );

  const masteredCount = [...progress.values()].filter(
    (p) => p.status === 'mastered',
  ).length;

  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  // Προτάσεις κατηγορίας: οι 5 builtin + ό,τι δικές σου κατηγορίες υπάρχουν ήδη.
  const categorySuggestions = useMemo(() => {
    const set = new Set<string>(BUILTIN_SKILL_CATEGORIES);
    for (const s of skills) set.add(s.category);
    return [...set];
  }, [skills]);

  const visibleSkills = skills.filter((s) => showArchived || !s.is_archived);
  const archivedCount = skills.filter((s) => s.is_archived).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('skills.title')}
        description={
          <>
            {visibleSkills.length} {t('skills.available')}
            {masteredCount > 0 && ` · ${t('skills.masteredCount', { count: masteredCount })}`}
          </>
        }
        action={
          !creating && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4.5 w-4.5" aria-hidden />
              {t('skills.newSkill')}
            </Button>
          )
        }
      />

      {creating && (
        <SkillCreateForm
          categorySuggestions={categorySuggestions}
          onCreated={(s) => {
            setCreating(false);
            // Ευθεία στο skill — το επόμενο βήμα είναι πάντα να προσθέσεις steps.
            navigate(`/skills/${s.id}`);
          }}
          onCancel={() => setCreating(false)}
        />
      )}

      <StepSuggestions />

      {visibleSkills.length === 0 && !creating ? (
        <div className="flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-10 text-center">
          <Logo className="h-10 w-10" />
          <p className="text-sm font-medium">{t('skills.emptyTitle')}</p>
          <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
            {t('skills.emptyHint')}
          </p>
          <p className="max-w-xs text-xs text-muted-foreground italic">
            {t('skills.emptyExamples')}
          </p>
          <Button variant="outline" className="mt-1" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            {t('skills.newSkill')}
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl bg-card">
          {visibleSkills.map((s) => (
            <SkillRow
              key={s.id}
              skill={s}
              total={stepStats.get(s.id)?.total ?? 0}
              done={stepStats.get(s.id)?.done ?? 0}
              onToggleArchive={() => void setSkillArchived(s.id, !s.is_archived)}
            />
          ))}
        </ul>
      )}

      {archivedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className="flex h-11 items-center px-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          {showArchived
            ? t('skills.hideArchived')
            : `${t('skills.showArchived')} (${archivedCount})`}
        </button>
      )}
    </div>
  );
}
