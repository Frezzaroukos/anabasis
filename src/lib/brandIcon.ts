import type { Hsl } from './contrast';

/**
 * Το εικονίδιο: το σήμα μπροστά στον ουρανό της εφαρμογής. Σούρουπο στο φωτεινό θέμα,
 * νύχτα στο σκούρο, με το χρώμα που διάλεξε ο χρήστης. Από εδώ βγαίνουν και τα αρχεία του
 * public/ (scripts/gen-brand-assets.mjs) και η καρτέλα του browser.
 */
export interface Mark {
  letter: string;
  route: string;
}

/** Τα δύο σχήματα του `branding/logo-v2/mark.svg`: το γράμμα και η διαδρομή του. */
export function readMark(svg: string): Mark {
  const [letter, route] = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]!);
  if (!letter || !route) throw new Error('mark.svg: περίμενα δύο paths');
  return { letter, route };
}

/** Το σήμα είναι ιχνηλατημένο ανάποδα· με αυτό στέκεται σε καμβά 64×64. */
export const MARK_TRANSFORM = 'translate(0,64) scale(0.00962406,-0.00962406)';

type Stop = readonly [offset: number, color: Hsl];

export const isGrey = ([, saturation]: Hsl) => saturation < 20;

export function skyStops(accent: Hsl, dark: boolean): Stop[] {
  const [hue] = accent;
  const grey = isGrey(accent);
  // Ως τον ορίζοντα περνά από το ροζ ή από το κίτρινο, όποιο είναι στον δρόμο του χρώματος.
  const sunset = hue < 170 ? 21 : 381;
  const dusk = hue + (sunset - hue) * 0.5;
  // Στην ίδια φωτεινότητα το πράσινο και το κίτρινο φαίνονται πιο ανοιχτά από το μοβ, και
  // το λευκό σήμα χανόταν μπροστά τους.
  const bright = grey || hue < 20 || hue > 200 ? 0 : hue > 50 && hue < 170 ? 18 : 12;
  if (dark) {
    return [
      [0, [hue, grey ? 10 : 52, 8]],
      [0.55, [hue, grey ? 9 : 50, 27 - bright / 2]],
      [0.86, [dusk, grey ? 12 : 36, 41 - bright / 2]],
      [1, [21, grey ? 34 : 56, 57]],
    ];
  }
  return [
    [0, [hue - 9, grey ? 10 : 54, grey ? 18 : 35 - bright / 2]],
    [0.5, [hue, grey ? 8 : 58, grey ? 40 : 56 - bright]],
    [0.82, [dusk, grey ? 16 : 42, 62 - bright * 0.8]],
    [1, [21, 87, 73]],
  ];
}

const css = ([h, s, l]: Hsl) => `hsl(${Math.round((h + 360) % 360)},${s}%,${l}%)`;

export interface IconLook {
  accent: Hsl;
  /** `device`: το αρχείο αποφασίζει μόνο του, από το θέμα της συσκευής. */
  theme: 'light' | 'dark' | 'device';
  /** Πόσο από το τετράγωνο πιάνει το σήμα. */
  scale: number;
  /** 0 όπου κόβει τις γωνίες το ίδιο το κινητό. */
  radius: number;
}

/** Στα 16 px της καρτέλας το σήμα θέλει όλο τον χώρο. */
export const TAB = { scale: 0.94, radius: 14.5 };
export const APP = { scale: 0.76, radius: 14.5 };
/** Το iPhone κόβει μόνο του τις γωνίες, και γεμίζει με μαύρο ό,τι βρει διάφανο. */
export const IPHONE = { scale: 0.76, radius: 0 };
/** Το Android κόβει σε κύκλο ή ό,τι άλλο: το σήμα μένει στο ασφαλές 80%. */
export const ANDROID = { scale: 0.6, radius: 0 };

/** Αν το θέμα το κρατά η συσκευή, ο νυχτερινός ουρανός κάθεται πάνω από τον άλλον. */
const NIGHT_BY_DEVICE = '<style>.n{opacity:0}@media(prefers-color-scheme:dark){.n{opacity:1}}</style>';

export function iconSvg({ letter, route }: Mark, { accent, theme, scale, radius }: IconLook): string {
  const sky = (id: string, dark: boolean, rest = '') =>
    `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
    skyStops(accent, dark)
      .map(([offset, color]) => `<stop offset="${offset}" stop-color="${css(color)}"/>`)
      .join('') +
    `</linearGradient><rect width="64" height="64" rx="${radius}" fill="url(#${id})"${rest}/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">` +
    (theme === 'device'
      ? NIGHT_BY_DEVICE + sky('d', false) + sky('n', true, ' class="n"')
      : sky('s', theme === 'dark')) +
    `<g transform="translate(32,32) scale(${scale}) translate(-32,-32)">` +
    `<g transform="${MARK_TRANSFORM}">` +
    `<path fill="#fff" d="${letter}"/><path fill="#ffd3ae" d="${route}"/></g></g></svg>`
  );
}
