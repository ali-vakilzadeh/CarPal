// Set up a business (provider plan PP3, PRV-GD-07, Docs/11 P-ONB-01..08). The shell lets this page open without a
// business; the settings come from this app's env and the region file.
import type { Metadata } from 'next';
import { BusinessSetup } from '@/features/onboarding/onboarding';
import { getTranslator } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';
import type { LocaleParams } from '../../layout';
import { setupSettings } from '../setup-settings';

export async function generateMetadata({ params }: { params: LocaleParams }): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: getTranslator(locale)('web.gate.create') } : {};
}

export default function StartPage() {
  return <BusinessSetup {...setupSettings()} />;
}
