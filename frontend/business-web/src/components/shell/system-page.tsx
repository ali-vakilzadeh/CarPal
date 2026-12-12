// System pages of the business web app (404, error; PP2b.T1): the word mark, a title, a line of text and one way back
// to the start page. A plain link on purpose: the start page may need the session again, and a full load is the safe
// way back from a failed render. No client code, so it also serves global-not-found.tsx.
import type { ReactNode } from 'react';
import type { Locale } from '@/lib/i18n/locales';

export function SystemPage({
  locale,
  title,
  text,
  homeLabel,
  children,
}: {
  locale: Locale;
  title: string;
  text: string;
  homeLabel: string;
  children?: ReactNode;
}) {
  return (
    <main id="main" className="cpw-system">
      <h1 className="cpw-system-title">{title}</h1>
      <p className="cpw-system-text">{text}</p>
      {children}
      <p>
        <a className="cp-btn cp-btn-secondary" href={`/${locale}`}>
          {homeLabel}
        </a>
      </p>
    </main>
  );
}
