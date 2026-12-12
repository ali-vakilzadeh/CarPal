'use client';
import { useT } from '@/lib/i18n/client';

export function StartPlaceholder() {
  const t = useT();
  return (
    <section className="cpw-page">
      <h1 className="cpw-page-title">{t('web.gate.create')}</h1>
      <p className="cpw-page-text">{t('web.section.later')}</p>
    </section>
  );
}
