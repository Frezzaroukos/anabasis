/**
 * Τέσσερις ώρες για το ίδιο βουνό. Η εικόνα παίρνει το φως της ώρας που τελείωσε η
 * προπόνηση, ώστε καμία να μη μοιάζει με την προηγούμενη. Η μέρα και η νύχτα έχουν τα
 * χρώματα της εφαρμογής (globals.css).
 */
export const LIGHTS = ['dawn', 'day', 'dusk', 'night'] as const;
export type Light = (typeof LIGHTS)[number];

export function lightAt(time: Date): Light {
  const hour = time.getHours();
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'dusk';
  return 'night';
}

export interface Palette {
  /** Από πάνω ως τον ορίζοντα: [θέση, χρώμα]. */
  sky: readonly (readonly [number, string])[];
  /** Από την πιο μακρινή ράχη στην πιο κοντινή. */
  ridges: readonly [string, string, string, string];
  /** Το φως πάνω στην κορυφή. */
  glow: string;
  ink: string;
  /** Με ποιο θέμα ταιριάζει το χρώμα που διάλεξε ο χρήστης. */
  theme: 'light' | 'dark';
  stars: boolean;
}

export const PALETTES: Record<Light, Palette> = {
  dawn: {
    sky: [
      [0, 'hsl(211 56% 70%)'],
      [0.34, 'hsl(203 58% 82%)'],
      [0.56, 'hsl(38 78% 89%)'],
      [0.74, 'hsl(26 92% 82%)'],
    ],
    ridges: ['hsl(214 36% 77%)', 'hsl(215 32% 63%)', 'hsl(219 33% 46%)', 'hsl(223 42% 29%)'],
    glow: 'hsl(38 96% 62%)',
    ink: 'hsl(222 48% 15%)',
    theme: 'light',
    stars: false,
  },
  day: {
    sky: [
      [0, 'hsl(225 62% 79%)'],
      [0.28, 'hsl(240 53% 86%)'],
      [0.52, 'hsl(329 40% 88%)'],
      [0.74, 'hsl(27 87% 87%)'],
    ],
    ridges: ['hsl(258 34% 79%)', 'hsl(252 30% 70%)', 'hsl(249 25% 56%)', 'hsl(249 28% 36%)'],
    glow: 'hsl(21 82% 54%)',
    ink: 'hsl(249 39% 14%)',
    theme: 'light',
    stars: false,
  },
  dusk: {
    sky: [
      [0, 'hsl(257 46% 27%)'],
      [0.3, 'hsl(292 38% 40%)'],
      [0.52, 'hsl(342 58% 56%)'],
      [0.72, 'hsl(24 94% 66%)'],
    ],
    ridges: ['hsl(330 40% 47%)', 'hsl(308 36% 35%)', 'hsl(284 38% 25%)', 'hsl(266 45% 15%)'],
    glow: 'hsl(33 100% 62%)',
    ink: 'hsl(30 100% 97%)',
    theme: 'dark',
    stars: false,
  },
  night: {
    sky: [
      [0, 'hsl(245 56% 8%)'],
      [0.32, 'hsl(249 52% 16%)'],
      [0.55, 'hsl(276 41% 25%)'],
      [0.74, 'hsl(338 33% 41%)'],
    ],
    ridges: ['hsl(271 32% 33%)', 'hsl(260 37% 26%)', 'hsl(253 43% 19%)', 'hsl(250 47% 11%)'],
    glow: 'hsl(23 100% 66%)',
    ink: 'hsl(256 58% 96%)',
    theme: 'dark',
    stars: true,
  },
};
