// Set up a business (provider plan PP3, PRV-GD-07, Docs/11 P-ONB-01..08). The shell lets this page open without a
// business; the settings come from this app's env and the region file.
import region from '@carpal/region-config/ir-pilot.json';
import type { Metadata } from 'next';
import { BusinessSetup } from '@/features/onboarding/onboarding';
import { regionCountry } from '@/features/onboarding/model';
import { getTranslator } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';
import { serverEnv } from '@/server/env';
import { mapStyleUrl } from '@/server/map-config';
import type { LocaleParams } from '../../layout';

export async function generateMetadata({ params }: { params: LocaleParams }): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: getTranslator(locale)('web.gate.create') } : {};
}

export default function StartPage() {
  const env = serverEnv();
  return (
    <BusinessSetup
      center={region.map.default_center}
      zoom={region.map.default_zoom}
      smsCodes={region.sms_country_codes}
      country={regionCountry(region.region_key)}
      timeZone={env.CARPAL_WEB_DEFAULT_TIME_ZONE}
      styleUrl={mapStyleUrl(env)}
      pwaUrl={env.CARPAL_WEB_PWA_URL.replace(/\/$/, '')}
    />
  );
}
