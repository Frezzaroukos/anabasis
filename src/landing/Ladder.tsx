import { LeverFigure } from '@/components/LeverFigure';
import { RUNGS, type Copy } from './copy';

/** Πόσα σκαλιά έχει ήδη ανέβει ο αθλητής του παραδείγματος. */
const DONE = 2;

/**
 * Μια σκάλα από μονόζυγα: σε κάθε σκαλί κρέμεται η επόμενη στάση του front lever. Η
 * βιολετί διαδρομή του σήματος την ανεβαίνει ως το σκαλί όπου βρίσκεσαι.
 */
export function Ladder({ copy }: { copy: Copy }) {
  return (
    <figure className="ladder">
      <ol aria-label={copy.skills.ladder}>
        {RUNGS.map(({ pose, seconds }, i) => (
          <li
            key={pose}
            style={{ '--i': i } as React.CSSProperties}
            className={i < DONE ? 'done' : i === DONE ? 'here' : 'ahead'}
            aria-current={i === DONE ? 'step' : undefined}
          >
            <p>
              {i === DONE && <em>{copy.skills.here}</em>}
              <strong>{copy.rungs[pose]}</strong>
              <span>{copy.skills.hold(seconds)}</span>
            </p>
            <LeverFigure pose={pose} className="lever" />
          </li>
        ))}
      </ol>
    </figure>
  );
}
