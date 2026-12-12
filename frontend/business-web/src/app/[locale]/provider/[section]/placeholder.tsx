'use client';
// The page of a section until its stage builds it (PP2b): the section's name and one line saying it arrives later.
import type { SectionKey } from '@/features/shell/model';
import { useT } from '@/lib/i18n/client';

export function SectionPlaceholder({ section }: { section: SectionKey }) {
  const t = useT();
  return (
    <section className="cpw-page">
      <h1 className="cpw-page-title">{t(`web.nav.${section}`)}</h1>
      <p className="cpw-page-text">{t('web.section.later')}</p>
    </section>
  );
}
