// A section of the provider Web UI (PP2b.T3). Every open section renders its page (PP5: Dashboard, Requests; PP6: Calendar;
// PP7: Profile; PP8: Portfolio; PP9: Reviews; PP11: Insights; PP12: Team, Settings, Help). SectionGate shows S-SHARED-07 to a role that may not open the section; the soon sections (Parts,
// Job log; PRV-GD-11) and unknown names have no page.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CalendarPage } from '@/features/calendar';
import { DashboardPage } from '@/features/dashboard';
import { HelpPage } from '@/features/help';
import { InsightsPage } from '@/features/insights';
import { PortfolioPage } from '@/features/portfolio';
import { ReviewsPage } from '@/features/reviews';
import { SettingsPage } from '@/features/settings';
import { ProfilePage } from '@/features/profile';
import { RequestsPage } from '@/features/requests';
import { TeamPage } from '@/features/team';
import { OPEN_SECTIONS, SECTION_SEGMENT, SectionGate, sectionOfSegment, type SectionKey } from '@/features/shell';
import { getTranslator } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';
import { serverEnv } from '@/server/env';
import { setupSettings } from '../setup-settings';

type Params = Promise<{ locale: string; section: string }>;

/** The page of each open section (the soon sections have none). */
const BUILT: Partial<Record<SectionKey, () => React.ReactNode>> = {
  dashboard: () => <DashboardPage />,
  requests: () => <RequestsPage />,
  calendar: () => <CalendarPage />,
  profile: () => <ProfilePage settings={setupSettings()} />,
  portfolio: () => <PortfolioPage settings={setupSettings()} />,
  reviews: () => <ReviewsPage />,
  insights: () => <InsightsPage />,
  team: () => <TeamPage />,
  settings: () => (
    <SettingsPage smsAvailable={serverEnv().CARPAL_WEB_PHONE_SIGNIN} vapidKey={serverEnv().CARPAL_WEB_VAPID_PUBLIC_KEY ?? null} />
  ),
  help: () => <HelpPage />,
};

export const dynamicParams = false;

export function generateStaticParams(): { section: string }[] {
  return OPEN_SECTIONS.map((key) => ({ section: SECTION_SEGMENT[key] }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, section } = await params;
  const s = sectionOfSegment(section);
  if (!s || !isLocale(locale)) return {};
  return { title: getTranslator(locale)(`web.nav.${s.key}`) };
}

export default async function SectionPage({ params }: { params: Params }) {
  const { section } = await params;
  const s = sectionOfSegment(section);
  if (!s || 'soon' in s) notFound();
  return <SectionGate section={s.key}>{BUILT[s.key]?.() ?? notFound()}</SectionGate>;
}
