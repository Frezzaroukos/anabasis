import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from './button';

const ARROW =
  'flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30';

/** Τα δύο βελάκια μιας γραμμής, όσο αλλάζεις τη σειρά της λίστας. */
export function MoveButtons({
  name,
  index,
  count,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  onMove: (delta: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        disabled={index === 0}
        onClick={() => onMove(-1)}
        aria-label={t('common.moveUp', { name })}
        className={ARROW}
      >
        <ChevronUp className="h-5 w-5" aria-hidden />
      </button>
      <button
        type="button"
        disabled={index === count - 1}
        onClick={() => onMove(1)}
        aria-label={t('common.moveDown', { name })}
        className={ARROW}
      >
        <ChevronDown className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

/** Πάνω από μια λίστα σε αλλαγή σειράς: τι κάνουν τα βελάκια και πώς τελειώνεις. */
export function ReorderBar({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-primary/10 py-2 pl-4 pr-2">
      <p className="text-sm">{t('common.reorderHint')}</p>
      <Button size="sm" onClick={onDone}>
        {t('common.done')}
      </Button>
    </div>
  );
}
