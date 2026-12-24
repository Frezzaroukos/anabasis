import { EXAMPLE_ALTITUDES, EXAMPLE_MOUNTAIN } from '@/features/ascent/example';
import { Ridges } from '@/features/ascent/Ridges';
import { HEIGHT, layersOf, percent, pointAt, stairPath, SUMMIT, WIDTH } from '@/features/ascent/route';
import { ClimbYear } from './ClimbYear';
import { shot } from './shots';
import type { Copy, Language } from './copy';

const { key, heightM } = EXAMPLE_MOUNTAIN;
const STAIRS = stairPath(key, heightM, 0, EXAMPLE_ALTITUDES);

/**
 * Το ίδιο βουνό και η ίδια σκάλα με την εφαρμογή, σε στατικό HTML. Σε μεγάλη οθόνη το
 * κινητό ανατέλλει ανάμεσα στην κορυφή και στην μπροστινή ράχη.
 */
export function HeroMountain({ language, copy }: { language: Language; copy: Copy }) {
  const stairs = { d: STAIRS, fill: 'none', pathLength: 1, vectorEffect: 'non-scaling-stroke' as const };
  return (
    <div className="mountain" role="img" aria-label={`${copy.hero.scene}. ${copy.hero.phone}`}>
      <Ridges mountain={EXAMPLE_MOUNTAIN} />
      <div className="rising">
        <div className="phone">
          {(['day', 'night'] as const).map((time) => (
            <img key={time} className={`is-${time}`} src={shot('home', language, time)} alt="" width="780" height="1688" loading="lazy" />
          ))}
        </div>
      </div>
      <svg aria-hidden viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
        <path
          transform={`translate(0 ${HEIGHT * (1 - SUMMIT)}) scale(1 ${SUMMIT})`}
          d={layersOf(key).at(-1)}
          fill="hsl(var(--ridge-4))"
        />
      </svg>
      <svg aria-hidden viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="stairs">
        <path {...stairs} />
        <path {...stairs} />
      </svg>
      <span className="summit" style={percent(pointAt(key, 1))}>
        {heightM} m
      </span>
      <span className="marker" style={percent(pointAt(key, EXAMPLE_ALTITUDES.at(-1)! / heightM))} />
    </div>
  );
}

export function Mountains({ language, copy }: { language: Language; copy: Copy }) {
  const { mountains } = copy;
  return (
    <section className="wrap mountains">
      <h2>{mountains.title}</h2>
      <p className="lead">{mountains.lead}</p>
      <div data-island="year">
        <ClimbYear language={language} />
      </div>
      <p className="friends">
        <strong>{mountains.friends}</strong> {mountains.friendsText}
      </p>
    </section>
  );
}
