import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { useAccount } from '@/lib/api/session';
import type { Account } from '@/lib/api/types';
import { downloadMyData } from '@/lib/download';
import { Button } from '@/components/ui/button';
import { GiftCode } from './GiftCode';
import { usePaymentState } from './paymentWatch';
import { PlanPicker } from './PlanPicker';

function headingKey(account: Account): string {
  const access = account.access;
  if (access?.level === 'trial') return 'trial';
  if (access?.level === 'pro') return 'pro';
  if (access?.allowed) return 'full';
  return account.has_billing || account.plan_source ? 'subscriptionEnded' : 'trialEnded';
}

/**
 * Διάλεξε πλάνο. Η ίδια σελίδα εμφανίζεται στη θέση κάθε άλλης όταν λήξει η
 * πρόσβαση — μαζί με την εξαγωγή, γιατί τα δεδομένα ανήκουν στον χρήστη.
 */
export function PlansPage() {
  const { t, i18n } = useTranslation();
  const account = useAccount();
  const [params] = useSearchParams();
  const payment = usePaymentState(false);
  if (!account) return null;

  const heading = headingKey(account);
  const date = account.access?.until
    ? new Date(account.access.until).toLocaleDateString(i18n.resolvedLanguage, {
        day: 'numeric',
        month: 'long',
      })
    : null;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          {t(`plans.heading.${heading}`)}
        </h1>
        <p className="text-muted-foreground">{t(`plans.lead.${heading}`, { date })}</p>
      </header>

      {payment === 'paid' && (
        <p className="rounded-xl bg-primary/10 p-4 text-sm font-medium" role="status">
          {t('plans.paid')}
        </p>
      )}

      {heading !== 'full' && (
        <>
          <PlanPicker account={account} wanted={params.get('buy')} />
          <GiftCode />
        </>
      )}

      {!account.access?.allowed && (
        <section className="space-y-3 border-t border-border pt-6">
          <h2 className="font-display text-xl font-semibold">{t('plans.dataTitle')}</h2>
          <p className="text-sm text-muted-foreground">{t('plans.dataBody')}</p>
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => void downloadMyData()}>
              <Download className="h-4 w-4" aria-hidden />
              {t('plans.download')}
            </Button>
            <Button asChild variant="ghost">
              <Link to="/settings/account">{t('plans.accountLink')}</Link>
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
