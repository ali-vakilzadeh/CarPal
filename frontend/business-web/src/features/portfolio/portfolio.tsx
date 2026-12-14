'use client';
// Portfolio of the provider Web UI (provider plan PP8.T1, P-PORT-01) as a master-detail page: the showcases on the
// inline-start side with their status, consent and photo count (archived ones left out; ?f= keeps the filter), the
// completed jobs without a showcase above them, and the chosen showcase or the new-showcase form beside them. The
// address keeps the choice: ?i=<item> opens the editor (P-PORT-02, editor.tsx), ?new=1 the jobs to pick from and
// ?new=<appointment> the new form (new-showcase.tsx). Copied in parts from pwa/src/features/provider/photos.tsx (PW7.T3).
// Engagement counts are not shown: PortfolioItem carries none yet (open item in the plan).
import { useQueryClient } from '@tanstack/react-query';
import type { Appointment, PortfolioItem } from '@carpal/api-contracts';
import { ShowcaseCard, StateBlock, showcaseTone } from '@carpal/business-ui';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Button, buttonClass } from '@/components/ds/button';
import { vehicleLine } from '@/features/requests';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { useApiInfiniteQuery, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import { ShowcaseEditor } from './editor';
import {
  LIMIT,
  SHOWCASE_FILTERS,
  coverThumb,
  isShowcaseFilter,
  jobsReadyForPhotos,
  photosOf,
  showcaseOrder,
  showcaseState,
  type ShowcaseFilter,
} from './model';
import { MediaLibrary } from './library';
import { NewShowcase, useAllShowcases } from './new-showcase';
import { isLibraryFilter } from './posts-model';
import { PostsTab } from './posts';

/** The settings the portfolio needs from the server (the consumer site, for "View public page"). */
export interface PortfolioSettings {
  pwaUrl: string;
}

/** The address of the page with the given changes to its query (the rest is kept; null removes a key). */
export function hrefWith(pathname: string, search: URLSearchParams, changes: Record<string, string | null>): string {
  const next = new URLSearchParams(search.toString());
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

/** The pane's keys: choosing one clears the others. */
const PANE = { i: null, new: null, job: null, ai: null, missed: null, p: null } as const;

/** The section's tabs (?tab=): the showcases, the media library (P-PORT-03) and the posts (PP8b). */
const TABS = ['showcases', 'library', 'posts'] as const;
type Tab = (typeof TABS)[number];

export function PortfolioPage({ settings }: { settings: PortfolioSettings }) {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams();
  const { orgId, role } = useActiveBusiness();
  const queryClient = useQueryClient();
  const fParam = search.get('f');
  const filter: ShowcaseFilter = isShowcaseFilter(fParam) ? fParam : 'all';
  const chosen = search.get('i');
  const fresh = search.get('new');
  const open = !!chosen || !!fresh;
  const mayCreate = providerMay(role, 'provider.portfolio_create');
  const tabParam = search.get('tab');
  const tab: Tab = tabParam === 'library' || tabParam === 'posts' ? tabParam : 'showcases';
  const mayPosts = providerMay(role, 'posts.org_list');

  const portfolio = useApiInfiniteQuery(
    'provider.portfolio_list',
    { path: { org_id: orgId }, query: { limit: LIMIT } },
    { refetchOnWindowFocus: true, staleTime: 15_000 },
  );
  const closed = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'closed', limit: LIMIT } });
  const all = portfolio.data?.pages.flatMap((p) => p.items) ?? [];
  // Ready visits are checked against every showcase, not only the pages loaded in the list.
  const every = useAllShowcases(orgId);
  const ready = closed.data && every.data ? jobsReadyForPhotos(closed.data.items, every.data) : [];
  const href = (changes: Record<string, string | null>) => hrefWith(pathname, search, { ...PANE, ...changes });
  const tabHref = (k: Tab) => hrefWith(pathname, search, { ...PANE, f: null, lf: null, tab: k === 'showcases' ? null : k });
  const lfParam = search.get('lf');

  return (
    <div className="cpw-port-page">
      <div className="cpw-port-head">
        <h1 className="cpw-page-title">{t('web.nav.portfolio')}</h1>
        <div className="cpw-port-head-actions">
          <Button
            size="sm"
            variant="ghost"
            icon="refresh"
            loading={(portfolio.isRefetching && !portfolio.isFetchingNextPage) || closed.isRefetching || every.isRefetching}
            onClick={() => {
              void portfolio.refetch();
              void every.refetch();
              void closed.refetch();
              void queryClient.invalidateQueries({ queryKey: ['posts.org_list'] });
              void queryClient.invalidateQueries({ queryKey: ['media.get', 'library'] });
            }}
          >
            {t('provider.photos.refresh')}
          </Button>
          {mayCreate && tab === 'showcases' ? (
            <Link href={href({ new: '1' })} className={buttonClass({ variant: 'primary', size: 'sm' })} data-testid="showcase-new" replace>
              <span className="cp-btn-label">{t('web.portfolio.create')}</span>
            </Link>
          ) : null}
        </div>
      </div>
      <nav className="cpw-port-tabs" aria-label={t('web.portfolio.tabs.label')}>
        {TABS.filter((k) => k !== 'posts' || mayPosts).map((k) => (
          <Link
            key={k}
            href={tabHref(k)}
            className="cpw-port-tab"
            aria-current={k === tab ? 'page' : undefined}
            data-testid={`tab-${k}`}
            replace
          >
            {t(`web.portfolio.tabs.${k}`)}
          </Link>
        ))}
      </nav>
      {tab === 'library' ? (
        <MediaLibrary
          orgId={orgId}
          filter={isLibraryFilter(lfParam) ? lfParam : 'all'}
          hrefOf={href}
          filterHref={(k) => hrefWith(pathname, search, { lf: k === 'all' ? null : k })}
        />
      ) : tab === 'posts' && mayPosts ? (
        <PostsTab orgId={orgId} chosen={search.get('p')} hrefOf={href} />
      ) : (
        <div className={open ? 'cpw-port-split has-detail' : 'cpw-port-split'}>
          <div className="cpw-port-master">
            {mayCreate && ready.length > 0 ? (
              <section className="cpw-port-ready" aria-labelledby="port-ready">
                <h2 id="port-ready" className="cpw-port-label m-0">
                  {t('provider.photos.ready', { count: ready.length })}
                </h2>
                <ul className="cpw-port-list" data-testid="ready-jobs">
                  {ready.slice(0, 5).map((a) => (
                    <li key={a.id}>
                      <ReadyJob a={a} href={href({ new: a.id })} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <div className="cpw-port-filters" role="group" aria-label={t('provider.photos.filters.label')}>
              {SHOWCASE_FILTERS.map((k) => (
                <Link
                  key={k}
                  href={hrefWith(pathname, search, { f: k === 'all' ? null : k })}
                  className="cpw-port-filter"
                  aria-current={k === filter ? 'true' : undefined}
                  replace
                >
                  {t(`provider.photos.filters.${k}`)}
                </Link>
              ))}
            </div>
            <Showcases
              items={portfolio.data ? all : null}
              pending={portfolio.isPending}
              onRetry={() => void portfolio.refetch()}
              filter={filter}
              chosen={chosen}
              hrefOf={(id) => href({ i: id })}
            />
            {portfolio.hasNextPage ? (
              <Button variant="secondary" size="sm" loading={portfolio.isFetchingNextPage} onClick={() => void portfolio.fetchNextPage()}>
                {t('web.portfolio.loadMore')}
              </Button>
            ) : null}
          </div>
          <section className="cpw-port-pane" aria-label={t('web.portfolio.detailLabel')}>
            {open ? (
              <>
                <Link href={href({})} className="cpw-link cpw-port-close" replace>
                  {t('web.portfolio.close')}
                </Link>
                {chosen ? (
                  <ShowcaseEditor
                    key={chosen}
                    orgId={orgId}
                    itemId={chosen}
                    jobId={search.get('job')}
                    aiState={search.get('ai')}
                    missed={Number(search.get('missed') ?? 0) || 0}
                    pwaUrl={settings.pwaUrl}
                    closeHref={href({})}
                  />
                ) : (
                  <NewShowcase key={fresh} orgId={orgId} appointmentId={fresh === '1' ? null : fresh} hrefOf={(changes) => href(changes)} />
                )}
              </>
            ) : (
              <p className="cpw-caption cpw-port-pick">{t(mayCreate ? 'web.portfolio.pick' : 'web.portfolio.pickOnly')}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Showcases({
  items,
  pending,
  onRetry,
  filter,
  chosen,
  hrefOf,
}: {
  items: PortfolioItem[] | null;
  pending: boolean;
  onRetry: () => void;
  filter: ShowcaseFilter;
  chosen: string | null;
  hrefOf: (id: string) => string;
}) {
  const t = useT();
  const f = useFormat();
  if (!items)
    return pending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('provider.photos.showcases')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('provider.photos.loadError')}
        action={<Button onClick={onRetry}>{t('common.actions.retry')}</Button>}
      />
    );
  const shown = showcaseOrder(items).filter((p) => filter === 'all' || showcaseState(p) === filter);
  if (shown.length === 0)
    return <StateBlock kind="empty" title={t(filter === 'all' ? 'provider.photos.empty' : 'provider.photos.emptyFilter')} />;
  return (
    <ul className="cpw-port-list" data-testid="showcase-list">
      {shown.map((p) => {
        const state = showcaseState(p);
        return (
          <li key={p.id}>
            <ShowcaseCard
              href={hrefOf(p.id)}
              linkAs={Link}
              className={p.id === chosen ? 'is-selected' : undefined}
              title={p.title}
              lang={p.content_locale}
              coverUrl={coverThumb(p)}
              status={{ text: t(`provider.photos.state.${state}`), tone: showcaseTone(state) }}
              meta={[
                p.job_date ? f.date(`${p.job_date}T12:00:00Z`, 'dateShort') : null,
                t('provider.photos.count', { count: photosOf(p).length }),
                t(`web.portfolio.consent.${p.customer_consent_status}`),
              ]
                .filter(Boolean)
                .join(' · ')}
              attention={state === 'draft'}
            />
          </li>
        );
      })}
    </ul>
  );
}

function ReadyJob({ a, href }: { a: Appointment; href: string }) {
  const t = useT();
  const f = useFormat();
  const work = a.service_task?.text ?? a.service_system?.text ?? null;
  return (
    <Link href={href} className="cpw-port-job" data-testid="ready-job" replace>
      <span className="cpw-port-job-body">
        <span>
          <bdi>{a.requester_display}</bdi> · <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
        </span>
        <span className="cpw-caption">
          {[work, a.completed_at ? t('provider.photos.completedOn', { date: f.date(a.completed_at, 'dateShort') }) : null]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <span className="cpw-port-label">{t('provider.photos.addPhotos')}</span>
    </Link>
  );
}
