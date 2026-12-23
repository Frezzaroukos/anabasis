import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore, Trophy } from 'lucide-react';
import type { Skill } from '@/lib/db/types';
import { SkillMark } from '@/components/SkillMark';
import { CategoryBadge } from '@/components/CategoryBadge';
import { RungStack } from './RungStack';
import { skillText } from '@/lib/skillText';
import { cn } from '@/lib/utils';

interface SkillRowProps {
  skill: Skill;
  mastered: boolean;
  total: number;
  done: number;
  onToggleArchive: () => void;
}

/**
 * Μία γραμμή skill — κοινή ανάμεσα στο SkillsPage και στην ενοποιημένη
 * βιβλιοθήκη (Exercises, βλ. ARCHITECTURE-V4 §4). `user_id === null` = seeded
 * (ίδια σύμβαση με τα exercises), δεν χρειάζεται ξεχωριστό builtin-set.
 */
export function SkillRow({ skill, mastered, total, done, onToggleArchive }: SkillRowProps) {
  const { t } = useTranslation();
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <li className={cn(skill.is_archived && 'opacity-50')}>
      <div className="flex min-h-[3.5rem] items-center gap-1 py-2.5 pl-4 pr-1.5 transition-colors hover:bg-elevated">
        <Link
          to={`/skills/${skill.id}`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-sm tap:min-h-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SkillMark code={skill.short_code} name={skill.name} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className="min-w-0 break-words text-sm font-medium">
                {skill.name}
                {mastered && (
                  <Trophy
                    className="ml-1.5 inline h-3.5 w-3.5 align-[-0.15em] text-gold-strong"
                    aria-hidden
                  />
                )}
              </p>
              {/* Έξω από το κείμενο που κόβεται: με ετικέτα μέσα του, το Safari βάζει «…»
                  και όταν χωράει ολόκληρο. */}
              <CategoryBadge category={skill.category} className="py-0" />
            </div>
            <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
              {skill.user_id !== null && `${t('skills.custom')} · `}
              {skillText(skill.ultimate_goal)}
            </p>
          </div>
          {/* Η πρόοδος δεξιά, σε σταθερή στήλη — σκανάρεις τη λίστα κάθετα και
              βλέπεις πού είσαι σε κάθε skill χωρίς να διαβάζεις. */}
          {total > 0 && (
            <div className="flex shrink-0 items-center gap-2">
              <RungStack pct={pct / 100} mastered={mastered} className="max-[359px]:hidden" />
              <span className="w-8 text-right font-mono text-xs tabular-nums text-muted-foreground">
                {done}/{total}
              </span>
            </div>
          )}
        </Link>
        <button
          type="button"
          onClick={onToggleArchive}
          aria-label={skill.is_archived ? t('skills.restore') : t('skills.archive')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-accent-foreground active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          {skill.is_archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
        </button>
      </div>
    </li>
  );
}
