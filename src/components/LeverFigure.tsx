/**
 * Τα πέντε σκαλιά του front lever, σε πλάγια όψη. Ο κορμός μένει οριζόντιος· από
 * σκαλί σε σκαλί ανοίγουν μόνο τα πόδια, και μαζί τους γέρνουν τα χέρια.
 */

const ARM = 62;
const TORSO = 58;
const THIGH = 42;
const SHIN = 42;

interface Pose {
  /** Κλίση των χεριών από την κατακόρυφο, σε μοίρες. */
  lean: number;
  /** Για κάθε πόδι: διεύθυνση μηρού και κνήμης (0 = μπροστά, 90 = πάνω). */
  legs: [thigh: number, shin: number][];
}

export const FRONT_LEVER_POSES = {
  tuck: { lean: 20, legs: [[128, -14]] },
  advancedTuck: { lean: 30, legs: [[92, 2]] },
  singleLeg: { lean: 38, legs: [[92, 2], [0, 0]] },
  straddle: { lean: 43, legs: [[13, 13], [-9, -9]] },
  full: { lean: 50, legs: [[0, 0]] },
} satisfies Record<string, Pose>;

export type LeverPose = keyof typeof FRONT_LEVER_POSES;

const rad = (deg: number) => (deg * Math.PI) / 180;
const step = ([x, y]: [number, number], length: number, deg: number): [number, number] => [
  x + length * Math.cos(rad(deg)),
  y - length * Math.sin(rad(deg)),
];
const point = ([x, y]: [number, number]) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** Το μονόζυγο στο (0,0): η φιγούρα κρέμεται από κάτω του. */
export function LeverFigure({ pose, className }: { pose: LeverPose; className?: string }) {
  const { lean, legs }: Pose = FRONT_LEVER_POSES[pose];
  const shoulder = step([0, 0], ARM, -90 - lean);
  const hip = step(shoulder, TORSO, 0);
  return (
    <svg viewBox="-76 -26 188 100" className={className} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M0 -26V-6" strokeWidth="1.5" opacity=".45" />
        <circle r="5.5" strokeWidth="2.5" />
        <g strokeWidth="11">
          <path d={`M0 5L${point(shoulder)}L${point(hip)}`} />
          {legs.map(([thigh, shin]) => {
            const knee = step(hip, THIGH, thigh);
            return (
              <path
                key={thigh}
                d={`M${point(hip)}L${point(knee)}L${point(step(knee, SHIN, shin))}`}
              />
            );
          })}
        </g>
      </g>
      <circle cx={shoulder[0] - 17} cy={shoulder[1] - 1} r="9" fill="currentColor" />
    </svg>
  );
}
