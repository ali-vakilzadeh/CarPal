'use client';
// Calendar of the provider Web UI (provider plan PP6; Docs/90 P-CAL-01, P-CAL-02; Docs/11 Ch.4 "Time off", Ch.8).
// Three tabs on one address: the calendar (T1), the availability settings (T2) and time off (T3). The address keeps
// the tab (?tab=), the view (?view=day|week), the day shown (?d=) and the location (?loc=), so a view can be linked and
// reloaded. Every day and time is the shop's (the location's time zone): provider.calendar is always asked for one
// location, so its days are cut in that zone. Booked visits open their request in Requests, where the shop answers,
// works the job and keeps internal notes (P-CAL-01 "open appointment", "add internal note"); a confirmed visit cannot
// get a new time from the shop (Docs/40 transitions: only check-in, no-show or cancel), so the calendar does not offer
// one. Open requests are not on the grid (provider.calendar holds booked visits only): they are listed beside it.
import type { Location } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { weekOrder } from '@/features/onboarding';
import { useActiveBusiness } from '@/features/shell';
import { useApiQuery } from '@/lib/api/query';
import { todayIso } from '@/lib/format/jalali';
import { useLocale, useT } from '@/lib/i18n/client';
import { CalendarBoard } from './board';
import { HoursSettings } from './hours-settings';
import { TABS, isIsoDate, isMode, isTab, pickLocation, type CalendarMode, type CalendarTab } from './model';
import { TimeOffPanel } from './time-off';

/** The address of the page with some query values changed (null removes one; the rest of the query is kept). */
export function hrefWith(pathname: string, search: URLSearchParams, patch: Record<string, string | null>): string {
  const next = new URLSearchParams(search.toString());
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

export function CalendarPage() {
  const t = useT();
  const locale = useLocale();
  const pathname = usePathname();
  const search = useSearchParams();
  const { orgId } = useActiveBusiness();
  const locations = useApiQuery('org.locations_list', { path: { org_id: orgId }, query: { limit: 50 } }, { staleTime: 60_000 });
  const tabParam = search.get('tab');
  const tab: CalendarTab = isTab(tabParam) ? tabParam : 'calendar';
  const href = (patch: Record<string, string | null>) => hrefWith(pathname, search, patch);

  return (
    <div className="cpw-cal-page">
      <h1 className="cpw-page-title">{t('web.nav.calendar')}</h1>
      <nav className="cpw-req-segments cpw-cal-tabs" aria-label={t('web.calendar.tabsLabel')}>
        {TABS.map((k) => (
          <Link
            key={k}
            href={href({ tab: k === 'calendar' ? null : k })}
            className="cpw-req-segment"
            aria-current={k === tab ? 'page' : undefined}
            data-tab={k}
            replace
          >
            {t(`web.calendar.tabs.${k}`)}
          </Link>
        ))}
      </nav>
      {!locations.data ? (
        locations.isError ? (
          <StateBlock
            kind="error"
            title={t('web.calendar.loadError')}
            action={<Button onClick={() => void locations.refetch()}>{t('common.actions.retry')}</Button>}
          />
        ) : (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.nav.calendar')} />
        )
      ) : (
        <WithLocation locations={locations.data.items} tab={tab} href={href} locale={locale} />
      )}
    </div>
  );
}

function WithLocation({
  locations,
  tab,
  href,
  locale,
}: {
  locations: readonly Location[];
  tab: CalendarTab;
  href: (patch: Record<string, string | null>) => string;
  locale: string;
}) {
  const t = useT();
  const search = useSearchParams();
  const location = pickLocation(locations, search.get('loc'));
  const timeZone = location?.timezone ?? 'UTC';
  const [now] = useState(() => Date.now());
  if (!location) return <StateBlock kind="empty" title={t('web.calendar.noLocation')} />;
  const active = locations.filter((l) => l.status !== 'inactive');
  const today = todayIso(timeZone, now);
  const d = search.get('d');
  const anchor = isIsoDate(d) ? d : today;
  const v = search.get('view');
  const mode: CalendarMode = isMode(v) ? v : 'week';
  return (
    <>
      {active.length > 1 ? (
        <div className="cpw-chips" role="group" aria-label={t('web.calendar.location')}>
          {active.map((l) => (
            <Link
              key={l.id}
              href={href({ loc: l.id })}
              replace
              className={l.id === location.id ? 'cp-chip is-selected' : 'cp-chip'}
              aria-current={l.id === location.id ? 'true' : undefined}
            >
              <bdi>{l.name ?? l.address_line_1}</bdi>
            </Link>
          ))}
        </div>
      ) : null}
      {tab === 'calendar' ? (
        <CalendarBoard
          key={location.id}
          location={location}
          mode={mode}
          anchor={anchor}
          today={today}
          firstDay={weekOrder(locale)[0]!}
          href={href}
        />
      ) : tab === 'hours' ? (
        <HoursSettings key={location.id} location={location} />
      ) : (
        <TimeOffPanel key={location.id} location={location} locations={active} today={today} from={isIsoDate(d) ? d : null} />
      )}
    </>
  );
}
