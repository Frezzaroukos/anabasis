import { useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { MountainScene } from '@/features/ascent/MountainScene';
import { HEIGHT, percent, pointAt, WIDTH } from '@/features/ascent/route';
import { standing } from '@/lib/ascent';
import type { Person } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { SCENE, sidesteps } from './sidesteps';

export interface Climber extends Pick<Person, 'avatar_url' | 'altitude_m'> {
  id: string;
  name: string;
  /** Το όνομα που έβαλε ο ίδιος, για το γράμμα στη θέση της φωτογραφίας. */
  own: string | null;
  isMe: boolean;
}

/** Όλη η παρέα στο ίδιο βουνό: το πρώτο που είναι ψηλότερο από όλους. */
export function FriendsMountain({
  climbers,
  className,
}: {
  climbers: readonly Climber[];
  className?: string;
}) {
  const highest = Math.max(0, ...climbers.map((c) => c.altitude_m));
  const { mountain } = standing(highest);
  const heightM = Math.max(mountain.heightM, highest);
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(350);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth || 350);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const points = climbers.map((c) => pointAt(mountain.key, c.altitude_m / heightM));
  const steps = sidesteps(
    points.map((p) => ({ x: (p.x / WIDTH) * width, y: (p.y / HEIGHT) * SCENE })),
    width,
  );
  const me = climbers.find((c) => c.isMe);
  return (
    <div ref={frame}>
      <MountainScene
        mountain={mountain}
        altitudeM={me?.altitude_m ?? 0}
        marker={<span />}
        className={cn('h-70', className)}
      >
      {climbers.map((c, i) => {
        const at = percent(points[i]!);
        return (
          <span
            key={c.id}
            title={c.name}
            style={{ top: at.top, left: `calc(${at.left} + ${steps[i]}px)` }}
            className={cn('absolute -translate-x-1/2 -translate-y-1/2', c.isMe && 'z-10')}
          >
            <Avatar
              name={c.own}
              url={c.avatar_url}
              className={cn(
                'h-9.5 w-9.5 shadow-md',
                c.isMe ? 'ring-3 ring-primary' : 'ring-2 ring-white',
              )}
            />
          </span>
        );
      })}
      </MountainScene>
      {/* Λίγο έδαφος κάτω από τη θάλασσα: χωρά ολόκληρος και όποιος μόλις ξεκίνησε. */}
      <div aria-hidden className="-mt-px h-7 bg-[hsl(var(--ridge-4))]" />
    </div>
  );
}
