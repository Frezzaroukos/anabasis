import { EXAMPLE_ALTITUDES, EXAMPLE_MOUNTAIN } from '@/features/ascent/example';
import { Ridges } from '@/features/ascent/MountainScene';
import { HEIGHT, percent, pointAt, stairPath, WIDTH } from '@/features/ascent/route';
import { MOUNTAINS } from '@/lib/ascent';
import type { Copy } from './copy';

const { key, heightM } = EXAMPLE_MOUNTAIN;
const STAIRS = stairPath(key, heightM, 0, EXAMPLE_ALTITUDES);

/** Το ίδιο βουνό και η ίδια σκάλα με την εφαρμογή, σε στατικό HTML. */
export function HeroMountain({ copy }: { copy: Copy }) {
  const stairs = { d: STAIRS, fill: 'none', pathLength: 1, vectorEffect: 'non-scaling-stroke' as const };
  return (
    <div className="mountain" role="img" aria-label={copy.hero.scene}>
      <Ridges mountain={EXAMPLE_MOUNTAIN} />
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

export function Mountains({ copy }: { copy: Copy }) {
  const { mountains } = copy;
  return (
    <section className="wrap mountains">
      <h2>{mountains.title}</h2>
      <p className="lead">{mountains.lead}</p>
      <ul>
        {MOUNTAINS.map((mountain, i) => (
          <li key={mountain.key}>
            <div className="peak">
              <Ridges mountain={mountain} />
            </div>
            <strong>{mountains.names[i]}</strong> {mountain.heightM} m
          </li>
        ))}
      </ul>
      <p className="friends">
        <strong>{mountains.friends}</strong> {mountains.friendsText}
      </p>
    </section>
  );
}
