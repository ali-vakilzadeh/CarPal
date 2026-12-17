// A section of the provider Web UI (PP2b.T3). Built sections (PP5: Dashboard, Requests; PP6: Calendar; PP7: Profile; PP8: Portfolio; PP9: Reviews; PP11: Insights) render their page; until its
// stage builds it, each other section shows its name and the stage that builds it. SectionGate shows S-SHARED-07 to a role that may not open the section; the soon sections (Parts,
// Job log; PRV-GD-11) and unknown names have no page.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CalendarPage } from '@/features/calendar';
import { DashboardPage } from '@/features/dashboard';
import { InsightsPage } from '@/features/insights';
import { PortfolioPage } from '@/features/portfolio';
import { ReviewsPage } from '@/features/reviews';
import { ProfilePage } from '@/features/profile';
import { RequestsPage } from '@/features/requests';
import { OPEN_SECTIONS, SECTION_SEGMENT, SectionGate, sectionOfSegment, type SectionKey } from '@/features/shell';
import { getTranslator } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';
import { setupSettings } from '../setup-settings';
import { SectionPlaceholder } from './placeholder';

type Params = Promise<{ locale: string; section: string }>;

/** The sections whose stage has built them. */
const BUILT: Partial<Record<SectionKey, () => React.ReactNode>> = {
  dashboard: () => <DashboardPage />,
  requests: () => <RequestsPage />,
  calendar: () => <CalendarPage />,
  profile: () => <ProfilePage settings={setupSettings()} />,
  portfolio: () => <PortfolioPage settings={setupSettings()} />,
  reviews: () => <ReviewsPage />,
  insights: () => <InsightsPage />,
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
  return <SectionGate section={s.key}>{BUILT[s.key]?.() ?? <SectionPlaceholder section={s.key} />}</SectionGate>;
}
