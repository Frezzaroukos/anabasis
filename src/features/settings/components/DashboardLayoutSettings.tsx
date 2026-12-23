import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { updateSettings } from '@/lib/db/queries';
import { useAppSettings } from '@/hooks/useAppSettings';
import {
  CARD_LABEL,
  resolveCardOrder,
  type CardPref,
} from '@/features/dashboard/cards';
import { Button } from '@/components/ui/button';
import { MoveButtons } from '@/components/ui/reorder';
import { Card, SectionTitle } from '@/components/ui/Section';
import { Switch } from '@/components/ui/switch';
import { cn, moveItem } from '@/lib/utils';

/**
 * «Η Αρχική σου»: ποιες κάρτες βλέπεις και με ποια σειρά.
 *
 * Γράφουμε ΠΑΝΤΑ την πλήρη, επιλυμένη λίστα, ώστε μια μελλοντική κάρτα να
 * μπαίνει στο τέλος αντί να «αιωρείται» χωρίς θέση.
 */
export function DashboardLayoutSettings() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const [reordering, setReordering] = useState(false);
  const order = resolveCardOrder(settings?.dashboard_cards);

  const save = (next: CardPref[]) => void updateSettings({ dashboard_cards: next });

  return (
    <Card>
      <SectionTitle
        action={
          <Button size="sm" variant="ghost" onClick={() => setReordering((on) => !on)}>
            {reordering ? t('common.done') : t('common.reorder')}
          </Button>
        }
      >
        {t('settings.dashboardLayout')}
      </SectionTitle>
      <p className="text-sm text-muted-foreground">{t('settings.dashboardLayoutHint')}</p>

      <ul className="mt-3 divide-y divide-border/60">
        {order.map(({ key, visible }, index) => {
          const name = t(CARD_LABEL[key]);
          return (
            <li key={key} className="flex min-h-14 items-center gap-3">
              <span
                className={cn(
                  'min-w-0 flex-1 break-words text-sm',
                  !visible && 'text-muted-foreground',
                )}
              >
                {name}
              </span>
              {reordering ? (
                <MoveButtons
                  name={name}
                  index={index}
                  count={order.length}
                  onMove={(delta) => save(moveItem(order, index, delta))}
                />
              ) : (
                <Switch
                  label={name}
                  checked={visible}
                  onChange={(next) =>
                    save(order.map((card) => (card.key === key ? { ...card, visible: next } : card)))
                  }
                />
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
