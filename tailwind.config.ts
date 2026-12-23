import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';
import plugin from 'tailwindcss/plugin';

const FONT = ['Commissioner Variable', 'system-ui', '-apple-system', 'sans-serif'].join(', ');

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '1rem',
      screens: { '2xl': '1280px' },
    },
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        elevated: 'hsl(var(--elevated))',
        field: 'hsl(var(--field))',
        gold: 'hsl(var(--gold))',
        // gold-strong: ίδια απόχρωση αλλά σκουρότερη στο light (24 90% 36%) — το
        // σκέτο --gold ως ΚΕΙΜΕΝΟ πάνω σε λευκό έβγαινε 2.88:1 (<4.5:1 WCAG AA).
        // Για γεμίσματα/badges μένει το gold· για κείμενο χρησιμοποιείται αυτό.
        'gold-strong': 'hsl(var(--gold-strong))',
        category: {
          push: 'hsl(var(--cat-push))',
          pull: 'hsl(var(--cat-pull))',
          legs: 'hsl(var(--cat-legs))',
          core: 'hsl(var(--cat-core))',
          mixed: 'hsl(var(--cat-mixed))',
        },
      },
      // Ως κείμενο, το ίδιο χρώμα όσο πιο σκούρο ή φωτεινό χρειάζεται για να διαβάζεται.
      textColor: {
        primary: 'hsl(var(--primary-text))',
        destructive: 'hsl(var(--destructive-text))',
      },
      // Λίγο μεγαλύτερα από τα συνηθισμένα: διαβάζονται με το κινητό στο πάτωμα.
      fontSize: {
        xs: ['0.8125rem', '1.125rem'],
        sm: ['0.9375rem', '1.3125rem'],
        base: ['1.0625rem', '1.5rem'],
      },
      borderRadius: {
        sm: 'calc(var(--radius) - 8px)',
        md: 'calc(var(--radius) - 4px)',
        lg: 'var(--radius)',
        xl: 'calc(var(--radius) + 8px)',
        '2xl': 'calc(var(--radius) + 12px)',
      },
      fontFamily: {
        sans: FONT,
        // Σκαλισμένα άκρα στους τίτλους και στους μεγάλους αριθμούς.
        display: [FONT, { fontVariationSettings: '"FLAR" 100, "VOLM" 100' }],
        // Αριθμοί σε στήλες: ίδιο πλάτος σε κάθε ψηφίο.
        mono: [FONT, { fontFeatureSettings: '"tnum"' }],
      },
    },
  },
  plugins: [
    animate,
    // `tap:` — στοχεύει κάθε συσκευή αφής (τηλέφωνο ΚΑΙ tablet), ΟΧΙ ποντίκι/desktop.
    // Δύο μέτωπα γιατί κανένα μόνο media δεν τα πιάνει όλα: τα τηλέφωνα (narrow
    // viewport) αναφέρουν pointer:fine στα headless προφίλ, ενώ τα tablet
    // αναφέρουν pointer:coarse. Το max-width πιάνει τα τηλέφωνα, το coarse τα
    // tablet· το desktop (fine + ≥1100px) δεν ταιριάζει σε κανένα → μένει πυκνό.
    // Χρήση: `tap:min-h-11 tap:min-w-11` για WCAG 2.5.5 στόχους αφής 44×44.
    plugin(({ addVariant }) => {
      addVariant('tap', ['@media (max-width: 1099px)', '@media (pointer: coarse)']);
    }),
  ],
};

export default config;
