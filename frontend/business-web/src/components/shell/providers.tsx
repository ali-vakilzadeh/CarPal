'use client';
// Client providers of every localized page (PP2b.T1, after the admin console's): translations of the page language,
// the formatters (Jalali in FA, Gregorian in EN), the typed API client with its TanStack Query cache (in memory only;
// cleared on sign-out and session end) and the hydration mark tests wait for. No guests here (PP1: guests off), so
// the client never computes proof-of-work up front.
import { useEffect, type ReactNode } from 'react';
import { ApiProvider } from '@/lib/api/query';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import type { Resources } from '@/lib/i18n/keys';
import type { Locale } from '@/lib/i18n/locales';

function HydrationMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return null;
}

export function AppProviders({
  locale,
  resources,
  timeZone,
  children,
}: {
  locale: Locale;
  resources: Resources;
  timeZone: string;
  children: ReactNode;
}) {
  return (
    <I18nProvider locale={locale} resources={resources}>
      <FormatProvider timeZone={timeZone} distanceUnit="km">
        <ApiProvider>
          <HydrationMark />
          {children}
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>
  );
}
