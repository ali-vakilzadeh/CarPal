'use client';
// 500 below the root layout (PP1, moved under [locale] in PP2b.T1, so the translations of the page language are
// loaded). Shows the server's error digest as a reference (never the message or stack, which may carry data) and a
// retry.
import { useEffect } from 'react';
import { useT } from '@/lib/i18n/client';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  useEffect(() => {
    document.title = t('web.system.error.metaTitle');
  }, [t]);
  return (
    <main id="main" className="cpw-system">
      <h1 className="cpw-system-title">{t('web.system.error.title')}</h1>
      <p className="cpw-system-text">{t('web.system.error.text')}</p>
      {error.digest ? <p className="cpw-system-text">{t('web.system.error.reference', { digest: error.digest })}</p> : null}
      <p>
        <button type="button" className="cp-btn cp-btn-primary" onClick={reset}>
          {t('web.system.error.retry')}
        </button>
      </p>
    </main>
  );
}
