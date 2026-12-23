import { useTranslation } from 'react-i18next';
import { Play, Pause } from 'lucide-react';
import { formatHMS } from '@/hooks/useSessionTimer';
import { useManualStopwatch } from '@/hooks/useManualStopwatch';

/**
 * Χειροκίνητο χρονόμετρο προπόνησης — ο χρήστης το ΞΕΚΙΝΑ/ΣΤΑΜΑΤΑ με τη θέλησή
 * του (owner: «το timer να το ξεκινάς με θέλησή σου και να το σταματάς»). Όχι
 * κυρίαρχο ρολόι-takeover· ένα μικρό, διακριτικό control δίπλα στον τίτλο. Ο
 * χρόνος περνάει ως τίμια διάρκεια στο endWorkout (βλ. useManualStopwatch).
 */
export function SessionTimer({ workoutId }: { workoutId: string }) {
  const { t } = useTranslation();
  const { seconds, running, toggle } = useManualStopwatch(workoutId);

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`${running ? t('workout.timer.pause') : t('workout.timer.start')}, ${formatHMS(seconds)}`}
      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[15px] font-semibold tabular-nums transition-colors tap:h-11 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring ${
        running
          ? 'bg-primary/12 text-primary'
          : 'bg-foreground/7 text-muted-foreground hover:text-foreground'
      }`}
    >
      {running ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
      {formatHMS(seconds)}
    </button>
  );
}
