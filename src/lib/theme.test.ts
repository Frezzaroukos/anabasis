import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage } from '@/test/fakeServer';
import { ACCENTS, applyTheme, followDevice, getStoredTheme, setAccent, settleTheme } from './theme';
import { skyStops } from './brandIcon';
import { contrast, toRgb } from './contrast';

const root = document.documentElement;
const icons = () => [...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')];
const tab = () => decodeURIComponent(icons()[0]!.href);

let device: { matches: boolean; change: () => void };

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  root.className = '';
  document.head.innerHTML = `
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />`;
  vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.');
  device = { matches: false, change: () => {} };
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('dark') && device.matches;
    },
    addEventListener: (_: string, listener: () => void) => (device.change = listener),
  }));
  return () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

describe('εικονίδιο καρτέλας', () => {
  it('φορά το χρώμα του χρήστη και αλλάζει με το θέμα', () => {
    applyTheme('light');
    const violetDay = tab();
    expect(violetDay).toContain('hsl(255,58%,56%)');

    setAccent('crimson');
    expect(tab()).toContain('hsl(348,58%,56%)');

    applyTheme('dark');
    expect(tab()).toContain('hsl(348,50%,27%)');
  });

  it('μένει ένα, ώστε ο browser να μη διαλέγει το σταθερό PNG', () => {
    applyTheme('light');
    expect(icons()).toHaveLength(1);
  });

  it('στο Safari μένουν τα έτοιμα αρχεία: εκεί η καρτέλα δεν αλλάζει', () => {
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.');
    applyTheme('dark');
    expect(icons().map((link) => link.getAttribute('href'))).toEqual(['/favicon.svg', '/favicon-32.png']);
  });

  it.each(ACCENTS)('το λευκό σήμα ξεχωρίζει μπροστά στον ουρανό: $label', ({ light, dark }) => {
    for (const [accent, night] of [
      [light, false],
      [dark, true],
    ] as const) {
      // Ως το 82% φτάνει το σήμα· πιο κάτω είναι μόνο ο ορίζοντας.
      for (const [offset, [h, s, l]] of skyStops(accent, night).filter(([at]) => at < 0.9)) {
        expect(contrast([1, 1, 1], toRgb([(h + 360) % 360, s, l])), `${offset}`).toBeGreaterThan(2.6);
      }
    }
  });
});

describe('η διαδρομή του σήματος', () => {
  const route = () => root.style.getPropertyValue('--route');

  it('έχει το χρώμα του χρήστη', () => {
    applyTheme('light');
    expect(route()).toBe(root.style.getPropertyValue('--primary'));
  });

  it('δεν χάνεται μέσα στο γράμμα όταν το χρώμα είναι γκρίζο', () => {
    setAccent('mono');
    for (const theme of ['light', 'dark'] as const) {
      applyTheme(theme);
      expect(route()).toMatch(/ 56%$/);
    }
  });

  it('θυμάται το χρώμα για την επόμενη οθόνη φόρτωσης', () => {
    setAccent('emerald');
    expect(localStorage.getItem('anabasis.boot')).toBe(route());
  });
});

describe('θέμα', () => {
  it('όποιος έρχεται πρώτη φορά βλέπει το θέμα της συσκευής του', () => {
    settleTheme();
    expect(getStoredTheme()).toBe('auto');
  });

  it.each(['anabasis.auth', 'anabasis.onboarded'])('όποιος είχε ήδη %s μένει στο φωτεινό', (key) => {
    localStorage.setItem(key, '1');
    settleTheme();
    expect(getStoredTheme()).toBe('light');
  });

  it('ό,τι έχει διαλέξει κάποιος δεν αλλάζει', () => {
    localStorage.setItem('anabasis.theme', 'dark');
    settleTheme();
    expect(getStoredTheme()).toBe('dark');
  });

  it('στο αυτόματο ακολουθεί τη συσκευή χωρίς να ξανανοίξει', () => {
    localStorage.setItem('anabasis.theme', 'auto');
    applyTheme('auto');
    followDevice();
    expect(root.classList.contains('dark')).toBe(false);

    device.matches = true;
    device.change();
    expect(root.classList.contains('dark')).toBe(true);
  });

  it('με δική του επιλογή δεν ακολουθεί τη συσκευή', () => {
    localStorage.setItem('anabasis.theme', 'light');
    applyTheme('light');
    followDevice();
    device.matches = true;
    device.change();
    expect(root.classList.contains('dark')).toBe(false);
  });
});
