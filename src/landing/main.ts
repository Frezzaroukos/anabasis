import type { BillingConfig } from '@/lib/api/types';
import { formatPrice } from '@/lib/money';
import { COPY, TRIAL_DAYS, type Language } from './copy';

const language = document.documentElement.lang as Language;
const copy = COPY[language];
const all = (selector: string) => document.querySelectorAll<HTMLElement>(selector);

/** Κάτω από τόσες θέσεις, το «απομένουν Ν» βοηθά κάποιον να αποφασίσει. */
const FEW_LEFT = 50;

/** Το HTML έχει τις τιμές της έκδοσης· ο server ξέρει τις σημερινές. */
function showBilling({ enabled, plans, trial_days, founding_limit }: BillingConfig): void {
  if (!enabled) return;

  for (const node of all('[data-trial]')) {
    node.hidden = trial_days === 0;
    if (node.childElementCount === 0) {
      node.textContent = node.innerText.replace(String(TRIAL_DAYS), String(trial_days));
    }
  }
  for (const node of all('[data-no-trial]')) node.hidden = trial_days > 0;

  const plan = (id: string) => plans.find((p) => p.id === id);
  const price = (p: { amount: number; currency: string }) =>
    formatPrice(p.amount, p.currency, language);
  const [monthly, founding, standard] = [plan('monthly'), plan('founding'), plan('standard')];
  const lifetime = founding?.available ? founding : standard;

  const fill = (card: HTMLElement | null, offer: typeof monthly) => {
    if (!card) return;
    card.hidden = !offer?.available;
    if (!offer) return;
    card.querySelector('[data-amount]')!.textContent = price(offer);
    card.querySelector('a')!.href = `/login?plan=${offer.id}`;
  };
  fill(document.querySelector('[data-plan="monthly"]'), monthly);

  const card = document.querySelector<HTMLElement>('[data-plan="lifetime"]');
  fill(card, lifetime);
  if (card && lifetime) {
    const text = copy.pricing.lifetime;
    card.querySelector('[data-text]')!.textContent =
      lifetime === founding && standard
        ? text.founding(founding_limit, price(standard))
        : text.standard;
    const left = card.querySelector<HTMLElement>('[data-left]')!;
    left.hidden = lifetime.remaining == null || lifetime.remaining > FEW_LEFT;
    left.textContent = text.left(lifetime.remaining ?? 0);
  }
  if (monthly && lifetime) {
    for (const node of all('[data-price-note]')) {
      node.textContent = copy.hero.note(price(monthly), price(lifetime));
    }
  }
}

fetch('/api/billing/config')
  .then((response) => (response.ok ? response.json() : Promise.reject(response)))
  .then(showBilling)
  .catch(() => {
    /* μένουν οι τιμές του HTML */
  });

// Ο αναγνώστης σημειώσεων ξυπνά λίγο πριν φανεί, όχι στο άνοιγμα της σελίδας.
const notes = document.querySelector('[data-notes]');
if (notes) {
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      void import('./notes').then(({ wakeNotes }) => wakeNotes(notes, language));
    },
    { rootMargin: '400px' },
  );
  near.observe(notes);
}
