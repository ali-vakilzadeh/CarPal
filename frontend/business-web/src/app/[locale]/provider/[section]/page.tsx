// A section of the provider Web UI (PP2b.T3). Until its stage builds it, each section shows its name and the stage
// that builds it. SectionGate shows S-SHARED-07 to a role that may not open the section; the soon sections (Parts,
// Job log; PRV-GD-11) and unknown names have no page.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OPEN_SECTIONS, SECTION_SEGMENT, SectionGate, sectionOfSegment } from '@/features/shell';
import { getTranslator } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';
import { SectionPlaceholder } from './placeholder';

type Params = Promise<{ locale: string; section: string }>;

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
  return (
    <SectionGate section={s.key}>
      <SectionPlaceholder section={s.key} />
    </SectionGate>
  );
}
