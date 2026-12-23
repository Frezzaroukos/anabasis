import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight } from 'lucide-react';
import { SkillStairs } from '@/features/skills/components/SkillStairs';
import { getActiveLadder } from '@/lib/db/queries';
import { skillUnit } from '@/lib/skillText';

/** Το skill που δουλεύεις τώρα: σε ποιο σκαλί είσαι και ποιο έρχεται. */
export function SkillLadderCard() {
  const { t } = useTranslation();
  const ladder = useLiveQuery(() => getActiveLadder(), []);
  if (!ladder) return null;

  const at = ladder.steps.findIndex((s) => s.state === 'current');
  const lines = [
    { label: t('dashboard.stepNow'), step: ladder.steps[at] },
    { label: t('dashboard.stepNext'), step: ladder.steps[at + 1] },
  ].filter(({ step }) => at >= 0 && step !== undefined);

  return (
    <Link
      to={`/skills/${ladder.skillId}`}
      className="block rounded-xl bg-card p-4.5 shadow-elevated transition active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[1.4rem] font-bold leading-tight tracking-tight">
            {ladder.skillName}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t('dashboard.ladderProgress', { done: ladder.done, total: ladder.total })}
          </p>
        </div>
        <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      </div>
      <div className="mt-1 md:grid md:grid-cols-2 md:items-end md:gap-8">
        <SkillStairs done={ladder.done} total={ladder.total} />
        <dl className="mt-4 space-y-1.5 md:mt-0">
          {lines.map(({ label, step }, i) => (
            <div key={label} className="flex items-baseline gap-3">
              <dt className="w-12 shrink-0 text-sm text-muted-foreground">{label}</dt>
              <dd className={i === 0 ? 'min-w-0 font-semibold' : 'min-w-0 text-muted-foreground'}>
                {step!.name}
                {step!.targetValue != null && (
                  <span className="whitespace-nowrap font-normal text-muted-foreground">
                    {` · ${step!.targetValue} ${skillUnit(step!.targetUnit)}`}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Link>
  );
}
