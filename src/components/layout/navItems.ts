import {
  CalendarDays,
  ClipboardList,
  Dumbbell,
  Layers,
  List,
  Scale,
  Settings,
  Target,
  User,
  Users,
} from 'lucide-react';
import { HomeIcon, StairsIcon } from './navIcons';

export interface NavPage {
  to: string;
  labelKey: string;
  Icon: React.ComponentType<{ className?: string }>;
}

/** Ένας χώρος της εφαρμογής. Στο κινητό είναι ένα tab και οι σελίδες του οι τίτλοι του. */
export interface Hub extends NavPage {
  pages: NavPage[];
  /** Σελίδες βάθους που ανήκουν εδώ, για να μένει αναμμένο το σωστό tab. */
  inside: RegExp;
}

export const HUBS: Hub[] = [
  { to: '/', labelKey: 'nav.today', Icon: HomeIcon, pages: [], inside: /^\/$/ },
  {
    to: '/calendar',
    labelKey: 'nav.calendar',
    Icon: CalendarDays,
    pages: [
      { to: '/calendar', labelKey: 'nav.month', Icon: CalendarDays },
      { to: '/history', labelKey: 'nav.history', Icon: List },
      { to: '/programs', labelKey: 'nav.programs', Icon: ClipboardList },
    ],
    inside: /^\/(calendar|history|programs)(\/|$)/,
  },
  {
    to: '/progress',
    labelKey: 'nav.progress',
    Icon: StairsIcon,
    pages: [
      { to: '/progress', labelKey: 'nav.exercises', Icon: Dumbbell },
      { to: '/skills', labelKey: 'nav.skills', Icon: Layers },
      { to: '/goals', labelKey: 'nav.goals', Icon: Target },
      { to: '/body', labelKey: 'nav.body', Icon: Scale },
    ],
    inside: /^\/(progress|exercises|skills|goals|body)(\/|$)/,
  },
  {
    to: '/me',
    labelKey: 'nav.me',
    Icon: User,
    pages: [
      { to: '/me', labelKey: 'nav.profile', Icon: User },
      { to: '/friends', labelKey: 'nav.friends', Icon: Users },
    ],
    inside: /^\/(me|friends|u|settings|plans|admin)(\/|$)/,
  },
];

export const SETTINGS_PAGE: NavPage = {
  to: '/settings',
  labelKey: 'nav.settings',
  Icon: Settings,
};

const clean = (pathname: string) => (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname);

/** Ο χώρος όπου η διαδρομή είναι μία από τις κύριες σελίδες του. */
export function hubWithPage(pathname: string): Hub | undefined {
  const path = clean(pathname);
  return HUBS.find((hub) => hub.pages.some((page) => page.to === path));
}

/** Ο χώρος στον οποίο ανήκει η διαδρομή, όσο βαθιά κι αν είναι. */
export function hubOf(pathname: string): Hub | undefined {
  const path = clean(pathname);
  return HUBS.find((hub) => hub.inside.test(path));
}
