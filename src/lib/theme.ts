import markSvg from '../../branding/logo-v2/mark.svg?raw';
import { iconSvg, IPHONE, isGrey, readMark, TAB, type IconLook } from './brandIcon';
import { contrast, mix, toRgb, type Hsl, type Rgb } from './contrast';

/**
 * Θέμα εμφάνισης. Το `theme` υπάρχει ήδη στο AppSettings (Dexie), αλλά αυτό
 * είναι async — για να μην «αναβοσβήνει» το app στο boot, κρατάμε ΚΑΙ ένα
 * σύγχρονο αντίγραφο στο localStorage και το εφαρμόζουμε πριν το πρώτο render.
 */
export type Theme = 'dark' | 'light' | 'auto';

const STORAGE_KEY = 'anabasis.theme';
const ACCENT_KEY = 'anabasis.accent';
/** Τα χρώματα του σήματος για την οθόνη φόρτωσης (public/theme-init.js). */
const BOOT_KEY = 'anabasis.boot';

/**
 * Το accent (κύριο χρώμα) είναι επιλογή του χρήστη. Κάθε preset δίνει το χρώμα του
 * γεμίσματος ανά θέμα· τι χρώμα παίρνουν τα γράμματα το βγάζει το `accentTokens`.
 * Το χρυσό των ρεκόρ (`--gold`) ΔΕΝ αλλάζει: επίτευξη = χρυσό, όποιο accent κι αν έχεις.
 */
export interface AccentPreset {
  key: string;
  label: string;
  /** χρώμα «δείγματος» για το κουμπί επιλογής */
  swatch: string;
  dark: Hsl;
  light: Hsl;
}

export const ACCENTS: AccentPreset[] = [
  { key: 'mono', label: 'Carbon', swatch: 'linear-gradient(135deg,#E8E8EC 50%,#101013 50%)', dark: [240, 9, 92], light: [240, 8, 12] },
  { key: 'blue', label: 'Ocean', swatch: 'hsl(212 90% 56%)', dark: [212, 90, 60], light: [214, 85, 46] },
  { key: 'emerald', label: 'Emerald', swatch: 'hsl(152 62% 45%)', dark: [152, 60, 50], light: [152, 65, 36] },
  { key: 'violet', label: 'Aurora', swatch: 'hsl(255 90% 64%)', dark: [255, 100, 70], light: [255, 86, 59] },
  { key: 'crimson', label: 'Crimson', swatch: 'hsl(348 83% 58%)', dark: [348, 85, 62], light: [348, 75, 50] },
  { key: 'cyan', label: 'Cyan', swatch: 'hsl(190 85% 50%)', dark: [190, 85, 55], light: [190, 80, 40] },
  { key: 'orange', label: 'Ember', swatch: 'hsl(22 90% 56%)', dark: [24, 90, 58], light: [22, 85, 48] },
  { key: 'gold', label: 'Gold', swatch: 'hsl(40 84% 56%)', dark: [40, 84, 56], light: [32, 78, 42] },
];

/** Τα φόντα του globals.css όπου γράφονται έγχρωμα γράμματα. */
export const SURFACES = {
  light: { card: [0, 0, 100], elevated: [252, 32, 95] },
  dark: { card: [250, 34, 14], elevated: [249, 32, 19] },
} as const;

const LETTERS: Hsl[] = [
  [0, 0, 100],
  [250, 41, 9],
];

const css = ([h, s, l]: Hsl) => `${h} ${s}% ${l}%`;

/**
 * Γέμισμα, κείμενο και γράμματα πάνω στο γέμισμα, για οποιοδήποτε χρώμα διαλέξει ο χρήστης.
 * Αλλάζει μόνο η φωτεινότητα, όσο χρειάζεται: το γέμισμα να φαίνεται πάνω σε κάρτα (3:1) και
 * τα γράμματα να διαβάζονται (4,5:1), και πάνω στο αχνό χρώμα του ίδιου του accent.
 */
export function accentTokens(base: Hsl, theme: 'dark' | 'light') {
  const card = toRgb(SURFACES[theme].card);
  const elevated = toRgb(SURFACES[theme].elevated);
  const shade = ([h, s, l]: Hsl, isEnough: (color: Rgb) => boolean): Hsl => {
    let light = l;
    // Σταματά πάντα: το μαύρο φτάνει στο φωτεινό θέμα και το λευκό στο σκούρο.
    while (!isEnough(toRgb([h, s, light]))) light += theme === 'dark' ? 1 : -1;
    return [h, s, light];
  };

  const lettersOn = (color: Rgb) =>
    LETTERS.map((hsl) => ({ hsl, ratio: contrast(toRgb(hsl), color) })).sort(
      (a, b) => b.ratio - a.ratio,
    )[0]!;

  const fill = shade(
    base,
    (color) => contrast(color, card) >= 3 && lettersOn(color).ratio >= 4.5,
  );
  const text = shade(
    fill,
    (color) => Math.min(contrast(color, elevated), contrast(color, mix(color, card, 0.1))) >= 4.5,
  );
  return { fill, text, onFill: lettersOn(toRgb(fill)).hsl };
}

/** Η κορυφή του ουρανού (`--sky`): με αυτήν ταιριάζει η μπάρα του κινητού. */
const THEME_COLOR = { light: '#A9B9EA', dark: '#0B0920' } as const;

const DEFAULT_ACCENT = 'violet';
const CUSTOM_ACCENT_KEY = 'anabasis.accent.custom';

/** Το hex του color picker σε HSL, γιατί τα tokens είναι σε HSL. */
export function hexToHslParts(hex: string): { h: number; s: number; l: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255,
    g = ((n >> 8) & 255) / 255,
    b = (n & 255) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0,
    s = 0;
  const d = max - min;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function getStoredCustomAccent(): string | null {
  try {
    return globalThis.localStorage?.getItem(CUSTOM_ACCENT_KEY) ?? null;
  } catch {
    return null;
  }
}

export function setCustomAccent(hex: string): boolean {
  const hsl = hexToHslParts(hex);
  if (!hsl) return false;
  try {
    globalThis.localStorage?.setItem(CUSTOM_ACCENT_KEY, hex);
    globalThis.localStorage?.setItem(ACCENT_KEY, 'custom');
  } catch {
    /* noop */
  }
  applyAccent('custom');
  return true;
}

export function getStoredAccent(): string {
  try {
    const v = globalThis.localStorage?.getItem(ACCENT_KEY);
    if (v === 'custom' && getStoredCustomAccent()) return 'custom';
    if (v && ACCENTS.some((a) => a.key === v)) return v;
  } catch {
    /* private mode */
  }
  return DEFAULT_ACCENT;
}

function chosenAccent(accentKey: string, theme: 'dark' | 'light'): Hsl {
  if (accentKey === 'custom') {
    const custom = hexToHslParts(getStoredCustomAccent() ?? '');
    if (custom) return [custom.h, custom.s, custom.l];
  }
  return (ACCENTS.find((a) => a.key === accentKey) ?? ACCENTS[0]!)[theme];
}

type Look = Pick<IconLook, 'accent' | 'theme'>;

/** Με τι ντύνεται το εικονίδιο για ένα θέμα και ένα χρώμα των ρυθμίσεων. */
export function lookOf(theme: Theme, accentKey: string): Look {
  const shown = resolveTheme(theme);
  return { theme: shown, accent: chosenAccent(accentKey, shown) };
}

export function applyAccent(accentKey: string): void {
  const root = document.documentElement;
  const theme = root.classList.contains('dark') ? 'dark' : 'light';
  const accent = chosenAccent(accentKey, theme);
  const { fill, text, onFill } = accentTokens(accent, theme);
  // Με το γκρίζο, η διαδρομή του σήματος έπαιρνε το χρώμα του γράμματος και χανόταν.
  const route = isGrey(accent) ? ([accent[0], accent[1], 56] as const) : fill;
  root.style.setProperty('--primary', css(fill));
  root.style.setProperty('--primary-text', css(text));
  root.style.setProperty('--primary-foreground', css(onFill));
  root.style.setProperty('--ring', css(fill));
  root.style.setProperty('--route', css(route));
  try {
    globalThis.localStorage?.setItem(BOOT_KEY, css(route));
  } catch {
    /* ιδιωτική περιήγηση */
  }
  if (isSafari()) dressHomeScreenIcon({ accent, theme });
  else dressTab({ accent, theme });
}

const MARK = readMark(markSvg);

export function iconUrl(shape: Pick<IconLook, 'scale' | 'radius'>, look: Look): string {
  return `data:image/svg+xml,${encodeURIComponent(iconSvg(MARK, { ...look, ...shape }))}`;
}

/** Το Safari δεν αλλάζει εικονίδιο καρτέλας όσο είναι ανοιχτή η σελίδα. */
const isSafari = () => navigator.vendor.startsWith('Apple');

/** Η καρτέλα φορά το χρώμα και το θέμα που διάλεξε ο χρήστης. */
function dressTab(look: Look): void {
  const [icon, ...rest] = document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]');
  if (!icon) return;
  icon.href = iconUrl(TAB, look);
  // Ανάμεσα σε SVG και PNG ο browser διάλεγε το σταθερό PNG.
  rest.forEach((link) => link.remove());
}

let dressing: ReturnType<typeof setTimeout> | undefined;

/**
 * Το iPhone κρατά το εικονίδιο που βρίσκει τη στιγμή που μπαίνει στην αρχική οθόνη, και
 * θέλει PNG. Γίνεται αφού ηρεμήσει η σελίδα, γιατί κανείς δεν το βλέπει ακόμα.
 */
function dressHomeScreenIcon(look: Look): void {
  clearTimeout(dressing);
  dressing = setTimeout(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    const picture = new Image();
    picture.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 180;
      canvas.getContext('2d')?.drawImage(picture, 0, 0, 180, 180);
      if (link) link.href = canvas.toDataURL('image/png');
    };
    picture.src = iconUrl(IPHONE, look);
  }, 1200);
}

/** Μια αλλαγή που ζήτησε ο χρήστης: ο ουρανός περνά μαλακά από τη μία ώρα στην άλλη. */
function fade(change: () => void): void {
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (still || !document.startViewTransition) change();
  else document.startViewTransition(change);
}

export function setAccent(accentKey: string): void {
  try {
    globalThis.localStorage?.setItem(ACCENT_KEY, accentKey);
  } catch {
    /* noop */
  }
  fade(() => applyAccent(accentKey));
}

export function getStoredTheme(): Theme {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (v === 'dark' || v === 'light' || v === 'auto') return v;
  } catch {
    /* private mode */
  }
  return 'auto';
}

/**
 * Όποιος έρχεται πρώτη φορά βλέπει το θέμα της συσκευής του. Όσοι χρησιμοποιούσαν ήδη την
 * εφαρμογή χωρίς να έχουν διαλέξει την ήξεραν φωτεινή, και έτσι τους μένει.
 */
export function settleTheme(): void {
  try {
    const storage = globalThis.localStorage;
    if (storage.getItem(STORAGE_KEY)) return;
    const known = storage.getItem('anabasis.auth') ?? storage.getItem('anabasis.onboarded');
    storage.setItem(STORAGE_KEY, known ? 'light' : 'auto');
  } catch {
    /* ιδιωτική περιήγηση */
  }
}

/** «auto» = ακολούθησε το σύστημα (matchMedia). */
export function resolveTheme(theme: Theme): 'dark' | 'light' {
  if (theme === 'auto') {
    const prefersDark = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
    return prefersDark ? 'dark' : 'light';
  }
  return theme;
}

export function applyTheme(theme: Theme): void {
  const resolved = resolveTheme(theme);
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  // theme-color meta ώστε η μπάρα του browser/PWA να ταιριάζει
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLOR[resolved]);
  // Το accent primary έχει διαφορετική φωτεινότητα σε dark/light — ξανα-εφάρμοσέ το.
  applyAccent(getStoredAccent());
}

export function setTheme(theme: Theme): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, theme);
  } catch {
    /* noop */
  }
  fade(() => applyTheme(theme));
}

/** Με το «Αυτόματο», το κινητό που γυρίζει σε σκούρο το βράδυ παίρνει μαζί και την εφαρμογή. */
export function followDevice(): void {
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getStoredTheme() === 'auto') fade(() => applyTheme('auto'));
  });
}
