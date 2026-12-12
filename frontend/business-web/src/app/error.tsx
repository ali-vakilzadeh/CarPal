'use client';
// 500 (PP1): errors below the root layout. Shows the server's error digest as a reference (never the message or
// stack, which may carry data) and a retry. The text follows the page's lang attribute, since PP1 has no client
// translation provider yet (PP2).
import { useEffect } from 'react';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { isLocale } from '@/lib/i18n/locales';

function texts() {
  const lang = typeof document === 'undefined' ? null : document.documentElement.lang;
  return BUNDLED[isLocale(lang) ? lang : 'fa'].web.system.error;
}

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const m = texts();
  useEffect(() => {
    document.title = m.metaTitle;
  }, [m]);
  return (
    <main id="main">
      <h1>{m.title}</h1>
      <p>{m.text}</p>
      {error.digest ? <p>{m.reference.replace('{{digest}}', error.digest)}</p> : null}
      <button type="button" onClick={reset}>
        {m.retry}
      </button>
    </main>
  );
}
