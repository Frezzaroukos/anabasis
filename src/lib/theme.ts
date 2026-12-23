import markSvg from '../../branding/logo-v2/mark.svg?raw';
import { contrast, mix, toRgb, type Hsl, type Rgb } from './contrast';

/**
 * Θέμα εμφάνισης. Το `theme` υπάρχει ήδη στο AppSettings (Dexie), αλλά αυτό
 * είναι async — για να μην «αναβοσβήνει» το app στο boot, κρατάμε ΚΑΙ ένα
 * σύγχρονο αντίγραφο στο localStorage και το εφαρμόζουμε πριν το πρώτο render.
 */
export type Theme = 'dark' | 'light' | 'auto';

const STORAGE_KEY = 'anabasis.theme';
const ACCENT_KEY = 'anabasis.accent';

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
  { key: 'violet', label: 'Aurora', swatch: 'hsl(264 100% 68%)', dark: [264, 100, 70], light: [264, 85, 58] },
  { key: 'crimson', label: 'Crimson', swatch: 'hsl(348 83% 58%)', dark: [348, 85, 62], light: [348, 75, 50] },
  { key: 'cyan', label: 'Cyan', swatch: 'hsl(190 85% 50%)', dark: [190, 85, 55], light: [190, 80, 40] },
  { key: 'orange', label: 'Ember', swatch: 'hsl(22 90% 56%)', dark: [24, 90, 58], light: [22, 85, 48] },
  { key: 'gold', label: 'Gold', swatch: 'hsl(40 84% 56%)', dark: [40, 84, 56], light: [32, 78, 42] },
];

/** Τα φόντα του globals.css όπου γράφονται έγχρωμα γράμματα. */
export const SURFACES = {
  light: { card: [0, 0, 100], elevated: [240, 8, 96] },
  dark: { card: [240, 9, 11], elevated: [240, 8, 16] },
} as const;

const LETTERS: Hsl[] = [
  [0, 0, 100],
  [240, 10, 6],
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

  // Τα κουμπιά σβήνουν προς τα κάτω στο 90% (button.tsx): στη μέση τους είναι στο 95%.
  const lettersOn = (color: Rgb) =>
    LETTERS.map((hsl) => {
      const letters = toRgb(hsl);
      const onButton = contrast(letters, mix(color, card, 0.95));
      return { hsl, ratio: Math.min(contrast(letters, color), onButton) };
    }).sort((a, b) => b.ratio - a.ratio)[0]!;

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

/*
 * Daylight/violet = το default του brand v4 — λευκό + γκρι + βιολετί, με
 * πορτοκαλί μόνο στα ρεκόρ. Ο χρήστης διαλέγει άλλο χρώμα ή custom.
 */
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

export function applyAccent(accentKey: string): void {
  const root = document.documentElement;
  const theme = root.classList.contains('dark') ? 'dark' : 'light';
  const { fill, text, onFill } = accentTokens(chosenAccent(accentKey, theme), theme);
  root.style.setProperty('--primary', css(fill));
  root.style.setProperty('--primary-text', css(text));
  root.style.setProperty('--primary-foreground', css(onFill));
  root.style.setProperty('--ring', css(fill));
  updateFavicon(...fill);
}

/**
 * Δυναμικό favicon: το πλήρες «Ascent A» (σταθερό dark A + διαδρομή στο
 * accent του χρήστη) πάνω σε φωτεινό πλακίδιο. Η γεωμετρία έρχεται από το
 * `branding/logo-v2/mark.svg` — ίδια πηγή με app icon, landing και `<Logo>`.
 * Η διαδρομή κλαμπάρεται σε φωτεινότητα 42–64% ώστε να διαβάζεται πάνω στο
 * λευκό πλακίδιο. Καθαρό SVG data URI — μηδέν assets.
 */
const FAVICON_PATHS = [...markSvg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);

export function updateFavicon(h: number, s: number, l: number): void {
  if (typeof document === 'undefined') return;
  const [darkPath, routePath] = FAVICON_PATHS;
  if (!darkPath || !routePath) return;
  const hue = Number.isFinite(h) ? h : 240;
  const sat = Number.isFinite(s) ? s : 8;
  const light = Math.min(64, Math.max(42, Number.isFinite(l) ? l : 58));
  const route = `hsl(${hue},${sat}%,${light}%)`;
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>` +
    `<rect width='64' height='64' rx='14.5' fill='#FCFCFD'/>` +
    `<g transform='translate(0,64) scale(0.00962406,-0.00962406)'>` +
    `<path fill='#1C1C21' d='${darkPath}'/>` +
    `<path fill='${route}' d='${routePath}'/>` +
    `</g></svg>`;
  const href = `data:image/svg+xml,${encodeURIComponent(svg)}`;

  let link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/svg+xml';
  link.href = href;
}

export function setAccent(accentKey: string): void {
  try {
    globalThis.localStorage?.setItem(ACCENT_KEY, accentKey);
  } catch {
    /* noop */
  }
  applyAccent(accentKey);
}

export function getStoredTheme(): Theme {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (v === 'dark' || v === 'light' || v === 'auto') return v;
  } catch {
    /* private mode */
  }
  return 'light';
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
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#101013' : '#FCFCFD');
  // Το accent primary έχει διαφορετική φωτεινότητα σε dark/light — ξανα-εφάρμοσέ το.
  applyAccent(getStoredAccent());
}

export function setTheme(theme: Theme): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, theme);
  } catch {
    /* noop */
  }
  applyTheme(theme);
}

/**
 * Παρακολούθηση αλλαγών συστήματος όταν το θέμα είναι «auto». Επιστρέφει
 * cleanup. Χωρίς αυτό, το «auto» δεν θα άλλαζε live όταν ο χρήστης αλλάζει
 * dark/light στο λειτουργικό.
 */
export function watchSystemTheme(getTheme: () => Theme): () => void {
  const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  if (!mq) return () => {};
  const handler = () => {
    if (getTheme() === 'auto') applyTheme('auto');
  };
  mq.addEventListener('change', handler);
  return () => mq.removeEventListener('change', handler);
}
