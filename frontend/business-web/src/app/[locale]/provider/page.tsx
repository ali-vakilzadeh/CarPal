import { redirect } from 'next/navigation';
import type { LocaleParams } from '../layout';

// /<locale>/provider opens the dashboard.
export default async function ProviderIndex({ params }: { params: LocaleParams }) {
  const { locale } = await params;
  redirect(`/${locale}/provider/dashboard`);
}
