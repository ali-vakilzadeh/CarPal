// "Create a business" (PRV-GD-07): PP3 builds the form. The shell lets this page open without a business.
import type { Metadata } from 'next';
import { getTranslator } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';
import type { LocaleParams } from '../../layout';
import { StartPlaceholder } from './placeholder';

export async function generateMetadata({ params }: { params: LocaleParams }): Promise<Metadata> {
  const { locale } = await params;
  return isLocale(locale) ? { title: getTranslator(locale)('web.gate.create') } : {};
}

export default function StartPage() {
  return <StartPlaceholder />;
}
