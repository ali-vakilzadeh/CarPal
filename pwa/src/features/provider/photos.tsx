'use client';
// PW-PHO-01 Photos (provider plan PW7.T3; mirrors the Web UI portfolio): the business's before/after showcases with
// their status (Draft, Waiting for customer, Being reviewed, Live, Declined; ?f= keeps the filter), "Jobs ready for
// photos" (completed CarPal visits without a showcase, PRV-OQ-06; the same reads as Today's Photos tile, so both show
// one number) and one primary action, "New before/after". One page of 50 each; more in the Web UI.
import type { Appointment, PortfolioItem } from '@carpal/api-contracts';
import { ShowcaseCard, StateBlock, showcaseTone } from '@carpal/business-ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Button, buttonClass } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { Icon } from '@/components/ds/icon';
import { SkeletonList } from '@/components/shell/skeleton';
import { useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import { useActiveBusiness } from './context';
import { jobsReadyForPhotos, workshopPath } from './model';
import {
  LIMIT,
  SHOWCASE_FILTERS,
  coverThumb,
  isShowcaseFilter,
  photosOf,
  showcaseOrder,
  showcaseState,
  type ShowcaseFilter,
} from './photos-model';
import { vehicleLine } from './requests-model';
import { OpenInWebUi } from './shell';

export function WorkshopPhotos() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { orgId } = useActiveBusiness();
  const fParam = search.get('f');
  const filter: ShowcaseFilter = isShowcaseFilter(fParam) ? fParam : 'all';
  // The same arguments as Today's Photos tile (one cache entry each).
  const portfolio = useApiQuery(
    'provider.portfolio_list',
    { path: { org_id: orgId }, query: { limit: LIMIT } },
    { refetchOnWindowFocus: true },
  );
  const closed = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'closed', limit: LIMIT } });
  const ready = closed.data && portfolio.data ? jobsReadyForPhotos(closed.data.items, portfolio.data.items) : [];

  const setFilter = (next: ShowcaseFilter) => {
    const q = new URLSearchParams(search.toString());
    if (next === 'all') q.delete('f');
    else q.set('f', next);
    const qs = q.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ''}`);
  };
  const refresh = () => {
    void portfolio.refetch();
    void closed.refetch();
  };

  return (
    <div className="pwa-ws-page">
      <div className="pwa-ws-page-head">
        <h1 className="pwa-ws-title">{t('provider.photos.title')}</h1>
        <Button size="sm" variant="ghost" icon="refresh" loading={portfolio.isRefetching || closed.isRefetching} onClick={refresh}>
          {t('provider.photos.refresh')}
        </Button>
      </div>
      <Link href={workshopPath(locale, 'photos/new')} className={buttonClass({ variant: 'primary' })} data-testid="photos-new">
        <Icon name="plus" size={20} />
        <span className="cp-btn-label">{t('provider.photos.new')}</span>
      </Link>

      {ready.length > 0 ? (
        <section className="pwa-stack-sm" aria-labelledby="photos-ready">
          <h2 id="photos-ready" className="pwa-text-label m-0">
            {t('provider.photos.ready', { count: ready.length })}
          </h2>
          <ul className="pwa-ws-list" data-testid="photos-ready">
            {ready.slice(0, 5).map((a) => (
              <li key={a.id}>
                <ReadyJob a={a} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="pwa-stack-sm" aria-labelledby="photos-showcases">
        <h2 id="photos-showcases" className="pwa-text-label m-0">
          {t('provider.photos.showcases')}
        </h2>
        <div className="pwa-inline-buttons" role="group" aria-label={t('provider.photos.filters.label')}>
          {SHOWCASE_FILTERS.map((k) => (
            <Chip key={k} selected={k === filter} onClick={() => setFilter(k)}>
              {t(`provider.photos.filters.${k}`)}
            </Chip>
          ))}
        </div>
        <Showcases q={portfolio} filter={filter} />
      </section>
    </div>
  );
}

function Showcases({
  q,
  filter,
}: {
  q: { data: { items: PortfolioItem[]; next_cursor: string | null } | undefined; isPending: boolean; refetch: () => Promise<unknown> };
  filter: ShowcaseFilter;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  if (!q.data)
    return q.isPending ? (
      <SkeletonList count={3} label={t('provider.photos.showcases')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('provider.photos.loadError')}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  const items = showcaseOrder(q.data.items).filter((p) => filter === 'all' || showcaseState(p) === filter);
  return (
    <>
      {items.length === 0 ? (
        <StateBlock kind="empty" title={t(filter === 'all' ? 'provider.photos.empty' : 'provider.photos.emptyFilter')} />
      ) : (
        <ul className="pwa-ws-list" data-testid="showcase-list">
          {items.map((p) => {
            const state = showcaseState(p);
            const n = photosOf(p).length;
            return (
              <li key={p.id}>
                <ShowcaseCard
                  href={workshopPath(locale, `photos/${encodeURIComponent(p.id)}`)}
                  linkAs={Link}
                  title={p.title}
                  lang={p.content_locale}
                  coverUrl={coverThumb(p)}
                  status={{ text: t(`provider.photos.state.${state}`), tone: showcaseTone(state) }}
                  meta={[p.job_date ? f.date(`${p.job_date}T12:00:00Z`, 'dateShort') : null, t('provider.photos.count', { count: n })]
                    .filter(Boolean)
                    .join(' · ')}
                  attention={state === 'draft'}
                />
              </li>
            );
          })}
        </ul>
      )}
      {q.data.next_cursor ? (
        <p className="pwa-text-caption m-0">
          {t('provider.photos.more')}{' '}
          <OpenInWebUi path="portfolio" className="pwa-link">
            {t('provider.menu.openWebUi')}
          </OpenInWebUi>
        </p>
      ) : null}
    </>
  );
}

function ReadyJob({ a }: { a: Appointment }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const work = a.service_task?.text ?? a.service_system?.text ?? null;
  return (
    <Link
      href={`${workshopPath(locale, 'photos/new')}?appointment=${encodeURIComponent(a.id)}`}
      className="pwa-card pwa-ws-job pwa-ws-job-link"
      data-testid="ready-job"
    >
      <span className="pwa-stack-xs pwa-ws-job-body">
        <span className="pwa-text-body">
          <bdi>{a.requester_display}</bdi> · <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
        </span>
        <span className="pwa-text-caption">
          {[work, a.completed_at ? t('provider.photos.completedOn', { date: f.date(a.completed_at, 'dateShort') }) : null]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <span className="pwa-text-label">{t('provider.photos.addPhotos')}</span>
    </Link>
  );
}
