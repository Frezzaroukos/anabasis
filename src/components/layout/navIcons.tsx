type IconProps = { className?: string };

const line = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/** Η κορυφή του σήματος: η αρχική είναι το βουνό σου. */
export function HomeIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <path d="m3 20 6.2-10.5 3 4.6L15 9.5 21 20z" />
      <path d="M15 9.5V4h4l-1 1.7 1 1.8h-4" />
    </svg>
  );
}

/** Η πρόοδος είναι σκάλα. */
export function StairsIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <path d="M3 20h5v-5h5v-5h5V5h3" />
    </svg>
  );
}
