import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Card, SectionTitle } from '@/components/ui/Section';
import { Button } from '@/components/ui/button';
import { useBillingConfig } from '@/features/account/useBillingConfig';
import { SellerLine } from './SellerLine';

/** Τα νομικά/ασφάλειας έγγραφα που εκθέτουμε ως σελίδες. */
const DOCS = ['privacy', 'terms', 'refund', 'safety'] as const;
type Doc = (typeof DOCS)[number];

interface Section {
  h: string;
  p: string;
}

/**
 * ΕΝΑ route (`/legal/:doc`) για Privacy / Terms / Refund / Safety. Το περιεχόμενο ζει
 * στο i18n (`legal.<doc>`, EN/EL) ώστε να είναι μεταφρασμένο και να μη
 * σκορπιστεί σε markup.
 */
export function LegalPage() {
  const { t } = useTranslation();
  const { doc } = useParams<{ doc: string }>();
  const { config } = useBillingConfig();

  if (!doc || !DOCS.includes(doc as Doc)) {
    return <Navigate to="/legal/privacy" replace />;
  }
  const kind = doc as Doc;

  // returnObjects: το κάθε έγγραφο = λίστα από {h, p}. Αν λείπει, [].
  const sections = t(`legal.${kind}.sections`, { returnObjects: true }) as Section[];
  const list = Array.isArray(sections) ? sections : [];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          {t(`legal.${kind}.title`)}
        </h1>
        <p className="text-xs text-muted-foreground">{t('legal.updated')}</p>
      </header>

      <Card>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t(`legal.${kind}.intro`)}
        </p>
        {kind !== 'safety' && <SellerLine seller={config?.seller} className="mt-3 leading-relaxed" />}
      </Card>

      {list.map((s, i) => (
        <Card key={i}>
          <SectionTitle>{s.h}</SectionTitle>
          <p className="-mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {s.p}
          </p>
        </Card>
      ))}

      {kind === 'refund' && (
        <Button asChild size="lg" className="w-full">
          <Link to="/withdraw">{t('withdraw.link')}</Link>
        </Button>
      )}
    </div>
  );
}
