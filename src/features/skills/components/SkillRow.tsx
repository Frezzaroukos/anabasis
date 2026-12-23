import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore } from 'lucide-react';
import type { Skill } from '@/lib/db/types';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { MiniStairs } from '@/features/friends/PersonView';
import { skillText } from '@/lib/skillText';
import { cn } from '@/lib/utils';

interface SkillRowProps {
  skill: Skill;
  total: number;
  done: number;
  onToggleArchive: () => void;
}

/** Ένα skill σε λίστα: όνομα, στόχος και σε ποιο σκαλί είσαι. */
export function SkillRow({ skill, total, done, onToggleArchive }: SkillRowProps) {
  const { t } = useTranslation();
  return (
    <li className={cn('flex items-center pr-1.5', skill.is_archived && 'opacity-50')}>
      <Link
        to={`/skills/${skill.id}`}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3.5 pl-4.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words font-semibold leading-snug">{skill.name}</span>
          <span className="line-clamp-2 text-sm text-muted-foreground">
            {skill.user_id !== null && `${t('skills.custom')} · `}
            {skillText(skill.ultimate_goal)}
          </span>
        </span>
        {total > 0 && <MiniStairs done={done} total={total} />}
      </Link>
      <ActionMenu
        name={skill.name}
        actions={[
          {
            label: t(skill.is_archived ? 'skills.restore' : 'skills.archive'),
            Icon: skill.is_archived ? ArchiveRestore : Archive,
            onSelect: onToggleArchive,
          },
        ]}
      />
    </li>
  );
}
