import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

/** Μένει πάνω από κάθε σελίδα του παραδείγματος, ώστε κανείς να μην το περάσει για δικό του. */
export function DemoBar() {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t('demo.label')}
      className="flex items-center justify-between gap-3 bg-foreground px-5 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-background md:px-8"
    >
      <p className="min-w-0 text-[13px] leading-snug">{t('demo.notice')}</p>
      <Button asChild size="sm" className="shrink-0">
        {/* Κανονικός σύνδεσμος: η σύνδεση είναι έξω από το παράδειγμα και θέλει νέα σελίδα. */}
        <a href="/login">{t('demo.start')}</a>
      </Button>
    </aside>
  );
}

/** Στη θέση των σελίδων που αφορούν αληθινό λογαριασμό. */
export function DemoStop() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-sm py-16 text-center">
      <h1 className="font-display text-2xl font-bold tracking-tight">{t('demo.stopTitle')}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">{t('demo.stopText')}</p>
      <Button asChild size="lg" className="mt-6">
        <a href="/login">{t('demo.start')}</a>
      </Button>
    </div>
  );
}
