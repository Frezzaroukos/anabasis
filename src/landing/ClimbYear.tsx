import { useState } from 'react';
import { Ridges } from '@/features/ascent/Ridges';
import { HEIGHT, percent, pointAt, stairPath, WIDTH } from '@/features/ascent/route';
import { MOUNTAINS, standing } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { COPY, type Language } from './copy';
import { SETS, yearOf } from './year';

const CHOICES = [1, 2, 3, 4, 5, 6];

/**
 * Ο επισκέπτης λέει πόσο συχνά προπονείται και βλέπει πού φτάνει σε έναν χρόνο. Κάθε
 * κομμάτι κειμένου είναι ένα string: το στατικό HTML δεν χωρίζει δύο κολλητά.
 */
export function ClimbYear({ language, start = 3 }: { language: Language; start?: number }) {
  const copy = COPY[language].mountains;
  const [perWeek, setPerWeek] = useState(start);
  const altitudes = yearOf(perWeek);
  const altitude = altitudes.at(-1)!;
  const { mountain: climbing, remainingM, summits } = standing(altitude);
  const next = MOUNTAINS.indexOf(climbing);

  return (
    <div className="year">
      <fieldset>
        <legend>{copy.question}</legend>
        <div className="choices">
          {CHOICES.map((n) => (
            <label key={n}>
              <input
                type="radio"
                name="per-week"
                value={n}
                checked={n === perWeek}
                onChange={() => setPerWeek(n)}
              />
              <span>{n}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="outcome" aria-live="polite">
        <span>{copy.year}</span> <strong>{`${formatNumber(altitude)} m`}</strong>
        {` ${copy.outcome(copy.climbed[summits.length - 1]!, formatNumber(remainingM), copy.climbed[next]!)}`}
      </p>
      <ul>
        {MOUNTAINS.map((mountain, i) => {
          const { key, heightM } = mountain;
          const state = i < next ? 'won' : i === next ? 'climbing' : 'ahead';
          const stairs = {
            d: stairPath(key, heightM, 0, altitudes),
            fill: 'none',
            vectorEffect: 'non-scaling-stroke' as const,
          };
          return (
            <li key={key} className={state}>
              <div className="peak">
                <Ridges mountain={mountain} />
                {state === 'climbing' && (
                  <>
                    <svg
                      aria-hidden
                      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                      preserveAspectRatio="none"
                      className="stairs"
                    >
                      <path {...stairs} />
                      <path {...stairs} />
                    </svg>
                    <span className="marker" style={percent(pointAt(key, altitude / heightM))} />
                  </>
                )}
              </div>
              <strong>{copy.names[i]}</strong>
              {` ${heightM} m`}
            </li>
          );
        })}
      </ul>
      <p className="note">{copy.assumption(SETS)}</p>
    </div>
  );
}
