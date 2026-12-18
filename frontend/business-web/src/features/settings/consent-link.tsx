'use client';
// The way to Settings › Consents from a page that the missing AI consent stops (Insights, the reviews summary and the
// suggestions of the business set-up).
import Link from 'next/link';
import { sectionPath } from '@/features/shell';
import { useLocale, useT } from '@/lib/i18n/client';
import { settingsTabHref } from './settings-model';

export function ConsentLink() {
  const t = useT();
  const locale = useLocale();
  return (
    <Link className="cpw-link" href={settingsTabHref(sectionPath(locale, 'settings'), 'consents')}>
      {t('web.settings.consents.open')}
    </Link>
  );
}
