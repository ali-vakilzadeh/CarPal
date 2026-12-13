'use client';
// Requests of the provider Web UI (PP5.T2: P-REQ-01 list, P-REQ-02 detail) as a master-detail page: the list on the
// inline-start side, the chosen request beside it on wide screens and under it on narrow ones. The address keeps the
// segment (?s=) and the chosen request (?r=), so a request can be linked, reloaded and opened from the dashboard.
// Nothing is chosen until the user picks a request: opening one moves a new request to provider_reviewing
// (request-detail.tsx), so the page never picks one by itself. Copied in parts from
// pwa/src/features/provider/requests.tsx (PW3.T2): segments New · Proposed · Upcoming, cards with vehicle, what it is
// about, urgency, the time that matters, age and the red safety mark (safety-critical first). New and Proposed come
// from one read of group=new, Upcoming from group=upcoming; "Load more" reads the next page (the Workshop app shows
// only one). Not copied: pull to refresh and 'My jobs'.
import type { Appointment } from '@carpal/api-contracts';
import { RequestCard, StateBlock, appointmentTone, urgencyTone } from '@carpal/business-ui';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { useActiveBusiness } from '@/features/shell';
import { useApiInfiniteQuery } from '@/lib/api/query';
import { createFormatter } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey, Translate } from '@/lib/i18n/keys';
import {
  SEGMENTS,
  cardTime,
  isSafetyCritical,
  isSegment,
  requestSubject,
  segmentGroup,
  segmentItems,
  shopTimeZone,
  vehicleLine,
  type Segment,
} from './model';
import { RequestDetail } from './request-detail';

const LIMIT = 50;

export function cardWhen(a: Appointment, t: Translate, fmt: (iso: string) => string, time: (iso: string) => string, now: number) {
  const w = cardTime(a, now);
  if (!w) return t('provider.requests.card.anyTime');
  const at = w.end ? `${fmt(w.start)}–${time(w.end)}` : fmt(w.start);
  return t(`provider.requests.card.${w.kind}`, { time: at });
}

/** The address of the page with the given segment and chosen request (the rest of the query is kept). */
function hrefWith(pathname: string, search: URLSearchParams, s: Segment, r: string | null): string {
  const next = new URLSearchParams(search.toString());
  if (s === 'new') next.delete('s');
  else next.set('s', s);
  if (r) next.set('r', r);
  else next.delete('r');
  const qs = next.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

export function RequestsPage() {
  const t = useT();
  const f = useFormat();
  const pathname = usePathname();
  const search = useSearchParams();
  const { orgId } = useActiveBusiness();
  const s = search.get('s');
  const segment: Segment = isSegment(s) ? s : 'new';
  const chosen = search.get('r');
  const [now] = useState(() => Date.now());
  const q = useApiInfiniteQuery(
    'provider.appointments_list',
    { path: { org_id: orgId }, query: { group: segmentGroup(segment), limit: LIMIT } },
    { refetchOnWindowFocus: true, staleTime: 15_000 },
  );
  const all = q.data?.pages.flatMap((p) => p.items) ?? [];
  const items = segmentItems(segment, all);
  const count = (seg: Segment) => (segmentGroup(seg) === segmentGroup(segment) && q.data ? segmentItems(seg, all).length : null);

  return (
    <div className="cpw-req-page">
      <div className="cpw-req-head">
        <h1 className="cpw-page-title">{t('provider.requests.title')}</h1>
        <Button size="sm" variant="ghost" icon="refresh" loading={q.isRefetching && !q.isFetchingNextPage} onClick={() => void q.refetch()}>
          {t('provider.requests.refresh')}
        </Button>
      </div>
      <div className={chosen ? 'cpw-req-split has-detail' : 'cpw-req-split'}>
        <div className="cpw-req-master">
          <nav className="cpw-req-segments" aria-label={t('provider.requests.segmentsLabel')}>
            {SEGMENTS.map((seg) => {
              const n = count(seg);
              return (
                <Link
                  key={seg}
                  href={hrefWith(pathname, search, seg, null)}
                  className="cpw-req-segment"
                  aria-current={seg === segment ? 'page' : undefined}
                  data-segment={seg}
                  replace
                >
                  {seg === 'workshop' ? t('web.requests.workshop') : t(`provider.requests.segments.${seg}`)}
                  {n !== null && n > 0 ? <span className="cpw-req-segment-count">{f.number(n)}</span> : null}
                </Link>
              );
            })}
          </nav>
          {!q.data ? (
            q.isPending ? (
              <div className="cpw-skeleton" aria-busy="true" aria-label={t('provider.requests.title')} />
            ) : (
              <StateBlock
                kind="error"
                title={t('provider.requests.loadError')}
                action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
              />
            )
          ) : items.length === 0 && !q.hasNextPage ? (
            <StateBlock kind="empty" title={t(`web.requests.empty.${segment}` as MessageKey)} />
          ) : (
            <ul className="cpw-req-list" data-testid="request-list">
              {items.map((a) => (
                <li key={a.id}>
                  <RequestItem a={a} now={now} href={hrefWith(pathname, search, segment, a.id)} selected={a.id === chosen} />
                </li>
              ))}
            </ul>
          )}
          {q.hasNextPage ? (
            <Button variant="secondary" size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {t('web.requests.loadMore')}
            </Button>
          ) : null}
          {q.isError && q.data ? <p className="cpw-caption">{t('provider.requests.loadError')}</p> : null}
        </div>
        <section className="cpw-req-pane" aria-label={t('web.requests.detailLabel')}>
          {chosen ? (
            <>
              <Link href={hrefWith(pathname, search, segment, null)} className="cpw-link cpw-req-close" replace>
                {t('web.requests.close')}
              </Link>
              <RequestDetail key={chosen} orgId={orgId} appointmentId={chosen} />
            </>
          ) : (
            <p className="cpw-caption cpw-req-pick">{t('web.requests.pick')}</p>
          )}
        </section>
      </div>
    </div>
  );
}

function RequestItem({ a, now, href, selected }: { a: Appointment; now: number; href: string; selected: boolean }) {
  const t = useT();
  const f = useFormat();
  // Times at the shop (its location's time zone), not the browser's.
  const shop = createFormatter(f.locale, t, shopTimeZone(a, f.timeZone));
  return (
    <RequestCard
      href={href}
      linkAs={Link}
      className={selected ? 'is-selected' : undefined}
      vehicle={vehicleLine(a.vehicle, f.digits)}
      subject={requestSubject(a)}
      lang={a.content_locale}
      requester={a.requester_display}
      status={{ label: t(`provider.status.${a.status}` as MessageKey), tone: appointmentTone(a.status) }}
      urgency={
        a.urgency_level === 'low'
          ? undefined
          : { label: t(`provider.requests.urgency.${a.urgency_level}`), tone: urgencyTone(a.urgency_level) }
      }
      safety={isSafetyCritical(a) ? t('provider.today.safetyMark') : undefined}
      when={cardWhen(
        a,
        t,
        (iso) => shop.date(iso, 'dateTime'),
        (iso) => shop.date(iso, 'time'),
        now,
      )}
      age={f.relative(a.created_at, now)}
    />
  );
}
