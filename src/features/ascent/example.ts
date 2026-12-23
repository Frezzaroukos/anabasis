import { MOUNTAINS } from '@/lib/ascent';

/** Η εικόνα στη σύνδεση και στη σελίδα υποδοχής: ο Ψηλορείτης από τη Φορτέτζα του Ρεθύμνου. */
export const EXAMPLE_MOUNTAIN = MOUNTAINS.find((m) => m.key === 'psiloritis')!;

/** Μια ανάβαση για παράδειγμα: 62 προπονήσεις, γύρω στα 26 m η καθεμία. */
export const EXAMPLE_ALTITUDES = Array.from({ length: 62 }, (_, i) => 26 * (i + 1) + ((i * 37) % 19));
