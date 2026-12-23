import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { Card, SectionTitle } from '@/components/ui/Section';
import { Wordmark } from '@/components/Logo';
import { ShareCard } from '../components/ShareCard';
import { SettingsHeader } from '../components/SettingsList';

/** Όπως ακριβώς το ζητούν οι πηγές: github.com/tilezen/joerd, docs/attribution.md. */
const TERRAIN_CREDIT =
  'Mapzen. Europe terrain data produced using Copernicus data and information funded by the European Union - EU-DEM layers. Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration. Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.';

/** Τι είναι η εφαρμογή, ποιος την έφτιαξε, από τι, και πώς τη στέλνεις. */
export function AboutSettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="space-y-5">
      <SettingsHeader title={t('settings.about')} description={t('settings.aboutDesc')} />

      <Card className="flex flex-col items-center py-7 text-center">
        <Wordmark />
        <p className="mt-2 text-[15px]">{t('app.tagline')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('settings.offlineNote')}</p>
      </Card>

      <Card>
        <SectionTitle className="mb-1">{t('settings.privacyTitle')}</SectionTitle>
        <p className="text-[15px] leading-relaxed text-muted-foreground">
          {t('settings.privacySummary')}
        </p>
      </Card>

      <ShareCard />

      <Card className="space-y-4">
        <SectionTitle className="mb-0">{t('settings.credits.title')}</SectionTitle>
        <div>
          <p className="font-medium">{t('settings.credits.code')}</p>
          <Source href="https://github.com/Frezzaroukos/anabasis">
            github.com/Frezzaroukos/anabasis
          </Source>
        </div>
        <div>
          <p className="font-medium">{t('settings.credits.mountains')}</p>
          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground" lang="en">
            {TERRAIN_CREDIT}
          </p>
        </div>
        <div>
          <p className="font-medium">{t('settings.credits.type')}</p>
          <Source href="https://github.com/kosbarts/Commissioner">Commissioner, SIL Open Font License</Source>
        </div>
      </Card>
    </div>
  );
}

function Source({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary tap:min-h-11"
    >
      {children}
      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
    </a>
  );
}
