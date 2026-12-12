// /<locale>: the business web app starts at the provider dashboard (PRV-GD-01). PP3 adds the "Create a business" path
// for an account without one; the vendor and fleet areas (FT1) add their own start pages.
import { redirect } from 'next/navigation';
import { isLocale } from '@/lib/i18n/locales';
import type { LocaleParams } from './layout';

export default async function LocaleHome({ params }: { params: LocaleParams }) {
  const { locale } = await params;
  redirect(`/${isLocale(locale) ? locale : 'fa'}/provider/dashboard`);
}
