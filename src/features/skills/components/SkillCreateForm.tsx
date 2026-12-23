import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createSkill } from '@/lib/db/queries';
import type { Skill } from '@/lib/db/types';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { SuggestInput } from '@/components/ui/suggest-input';

const DIFFICULTIES = ['1', '2', '3', '4', '5'] as const;

interface SkillCreateFormProps {
  categorySuggestions: string[];
  onCreated: (skill: Skill) => void;
  onCancel: () => void;
}

/** Νέο skill, από τη σελίδα των skills και από τη βιβλιοθήκη ασκήσεων. */
export function SkillCreateForm({ categorySuggestions, onCreated, onCancel }: SkillCreateFormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [difficulty, setDifficulty] = useState<(typeof DIFFICULTIES)[number]>('3');
  const [description, setDescription] = useState('');
  const [ultimateGoal, setUltimateGoal] = useState('');
  const [busy, setBusy] = useState(false);

  const onCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const s = await createSkill({
        name: trimmed,
        category: category.trim() || undefined,
        difficulty: Number(difficulty) as Skill['difficulty'],
        description: description.trim() || undefined,
        ultimate_goal: ultimateGoal.trim() || undefined,
      });
      onCreated(s);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="animate-page-enter space-y-4 rounded-xl bg-card p-4.5 shadow-elevated">
      <Field label={t('skills.namePlaceholder')}>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <SuggestInput
        label={t('exercises.form.category')}
        value={category}
        onChange={setCategory}
        suggestions={categorySuggestions}
        placeholder={t('skills.categoryPlaceholder')}
      />
      <FieldGroup label={t('skills.difficulty')}>
        <Segmented
          label={t('skills.difficulty')}
          value={difficulty}
          options={DIFFICULTIES.map((d) => ({ value: d, label: d }))}
          onChange={setDifficulty}
        />
      </FieldGroup>
      <Field label={t('skills.descriptionPlaceholder')}>
        <Input value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label={t('skills.goalPlaceholder')}>
        <Input value={ultimateGoal} onChange={(e) => setUltimateGoal(e.target.value)} />
      </Field>

      <div className="flex gap-2">
        <Button className="flex-1" disabled={!name.trim() || busy} onClick={() => void onCreate()}>
          {t('common.save')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </section>
  );
}
