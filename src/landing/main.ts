import type { BillingConfig, BillingPlan } from '@/lib/api/types';
import { formatPrice } from '@/lib/money';
import { COPY, type Language } from './copy';

const language = document.documentElement.lang as Language;
const copy = COPY[language];
const all = (selector: string) => document.querySelectorAll<HTMLElement>(selector);

/** Κάτω από τόσες θέσεις, το «απομένουν Ν» βοηθά κάποιον να αποφασίσει. */
const FEW_LEFT = 50;

/** Το HTML έχει τις τιμές της έκδοσης· ο server ξέρει τις σημερινές. */
function showBilling({ enabled, opens_at, plans, trial_days, founding_limit }: BillingConfig): void {
  if (plans.length === 0) return;
  const { pricing, hero } = copy;
  const price = (cents: number) => formatPrice(cents, 'eur', language);
  const plan = (id: string) => plans.find((p) => p.id === id);
  const [founding, standard, yearly] = [plan('founding'), plan('standard'), plan('yearly')];
  const lifetime = founding?.available ? founding : standard;

  const status = document.querySelector('[data-status]')!;
  if (enabled) status.textContent = trial_days > 0 ? pricing.trial(trial_days) : '';
  else {
    const date = opens_at && new Date(opens_at).toLocaleDateString(language, { day: 'numeric', month: 'long' });
    status.textContent = date ? pricing.earlyUntil(date) : pricing.early;
  }
  if (enabled && trial_days === 0) {
    for (const button of all('[data-start]')) button.textContent = hero.ctaPlain;
  }

  const fill = (id: string, offer: BillingPlan | undefined, text?: string) => {
    const card = document.querySelector<HTMLElement>(`[data-plan="${id}"]`)!;
    card.hidden = !offer?.available;
    if (!offer) return;
    card.querySelector('[data-amount]')!.textContent = price(offer.amount);
    if (text) card.querySelector('[data-text]')!.textContent = text;
    const button = card.querySelector('a')!;
    button.hidden = !enabled;
    button.href = `/login?plan=${offer.id}`;
  };
  fill('monthly', plan('monthly'));
  fill('yearly', yearly, yearly && pricing.yearly.text(price(yearly.amount / 12)));
  const left = lifetime?.remaining;
  fill(
    'lifetime',
    lifetime,
    left != null && left <= FEW_LEFT
      ? pricing.lifetime.left(left)
      : lifetime === founding && standard
        ? pricing.lifetime.founding(founding_limit, price(standard.amount))
        : pricing.lifetime.standard,
  );
}

fetch('/api/billing/config')
  .then((response) => (response.ok ? response.json() : Promise.reject(response)))
  .then(showBilling)
  .catch(() => {
    /* μένουν οι τιμές του HTML */
  });

// Ό,τι απαντά στον επισκέπτη ξυπνά λίγο πριν φανεί, όχι στο άνοιγμα της σελίδας.
const near = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      near.unobserve(target);
      void import('./islands').then(({ wake }) => wake(target as HTMLElement, language));
    }
  },
  { rootMargin: '400px' },
);
for (const island of all('[data-island]')) near.observe(island);

// ── Μέρα και νύχτα: η ίδια ρύθμιση με την εφαρμογή ──
const root = document.documentElement;
const time = document.querySelector<HTMLButtonElement>('[data-time]')!;
const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;
const bar = document.querySelector('meta[name="theme-color"]')!;

function show(night: boolean): void {
  root.classList.toggle('dark', night);
  time.ariaLabel = night ? copy.nav.toDay : copy.nav.toNight;
  time.title = time.ariaLabel;
  bar.setAttribute('content', night ? '#0B0920' : '#A9B9EA');
  icon.href = `/favicon-${night ? 'night' : 'day'}.svg?v=5`;
}

show(root.classList.contains('dark'));
time.hidden = false;
time.addEventListener('click', () => {
  const night = !root.classList.contains('dark');
  try {
    localStorage.setItem('anabasis.theme', night ? 'dark' : 'light');
  } catch {
    /* ιδιωτική περιήγηση: αλλάζει μόνο για τώρα */
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !document.startViewTransition) show(night);
  else document.startViewTransition(() => show(night));
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ({ matches }) => {
  if (!localStorage.getItem('anabasis.theme')) show(matches);
});
