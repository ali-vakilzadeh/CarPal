'use client';
// Media library of the provider Web UI (provider plan PP8b.T3, P-PORT-03): a grid of the photos the business uses,
// with the customer's consent, the plate-and-face check and where each photo is used. The contract has no media list
// operation (open item in the plan), so the grid is assembled from the photos of every showcase and post (libraryOf);
// a photo nobody uses is not listed, which is why new photos are added through a new showcase or post, not here.
// Tags are not offered: MediaAsset has none. Each visible photo's statuses come from media.get, a page at a time.
import type { MediaAsset } from '@carpal/api-contracts';
import { StateBlock, StatusChip, type StatusTone } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button, buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { useApiClient } from '@/lib/api/query';
import { useT } from '@/lib/i18n/client';
import type { MessageKey, Translate } from '@/lib/i18n/keys';
import { useAllShowcases } from './new-showcase';
import { LIBRARY_FILTERS, LIBRARY_PAGE, libraryOf, type LibraryFilter, type LibraryPhoto } from './posts-model';
import { useAllPosts } from './posts';

type HrefOf = (changes: Record<string, string | null>) => string;

export function MediaLibrary({
  orgId,
  filter,
  hrefOf,
  filterHref,
}: {
  orgId: string;
  filter: LibraryFilter;
  hrefOf: HrefOf;
  filterHref: (f: LibraryFilter) => string;
}) {
  const t = useT();
  const { role } = useActiveBusiness();
  const showcases = useAllShowcases(orgId);
  const posts = useAllPosts(orgId);
  const [count, setCount] = useState(LIBRARY_PAGE);
  const mayShowcase = providerMay(role, 'provider.portfolio_create');
  const mayPost = providerMay(role, 'posts.create') && !posts.off;

  const head = (
    <div className="cpw-lib-head">
      <p className="cpw-text-body m-0">{t('web.library.intro')}</p>
      <div className="cpw-port-head-actions">
        {mayShowcase ? (
          <Link href={hrefOf({ tab: null, new: '1' })} className={buttonClass({ variant: 'secondary', size: 'sm' })} replace>
            <span className="cp-btn-label">{t('web.library.addShowcase')}</span>
          </Link>
        ) : null}
        {mayPost ? (
          <Link href={hrefOf({ tab: 'posts', p: 'new' })} className={buttonClass({ variant: 'secondary', size: 'sm' })} replace>
            <span className="cp-btn-label">{t('web.library.addPost')}</span>
          </Link>
        ) : null}
      </div>
    </div>
  );

  if (!showcases.data || (!posts.data && !posts.off))
    return (
      <section className="cpw-lib" aria-labelledby="lib-title">
        <h2 id="lib-title" className="sr-only">
          {t('web.portfolio.tabs.library')}
        </h2>
        {head}
        {showcases.isError || (posts.isError && !posts.off) ? (
          <StateBlock
            kind="error"
            title={t('web.library.loadError')}
            action={
              <Button
                onClick={() => {
                  void showcases.refetch();
                  void posts.refetch();
                }}
              >
                {t('common.actions.retry')}
              </Button>
            }
          />
        ) : (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.portfolio.tabs.library')} />
        )}
      </section>
    );

  const every = libraryOf(showcases.data, posts.data ?? []);
  const photos = every.filter(
    (p) => filter === 'all' || p.uses.some((u) => (filter === 'showcases' ? u.kind === 'showcase' : u.kind === 'post')),
  );
  const shown = photos.slice(0, count);

  return (
    <section className="cpw-lib" aria-labelledby="lib-title">
      <h2 id="lib-title" className="sr-only">
        {t('web.portfolio.tabs.library')}
      </h2>
      {head}
      <div className="cpw-port-filters" role="group" aria-label={t('web.library.filterLabel')}>
        {LIBRARY_FILTERS.map((k) => (
          <Link key={k} href={filterHref(k)} className="cpw-port-filter" aria-current={k === filter ? 'true' : undefined} replace>
            {t(`web.library.filters.${k}`)}
          </Link>
        ))}
      </div>
      {posts.off ? <p className="cpw-caption">{t('web.library.postsOff')}</p> : null}
      {shown.length === 0 ? (
        <StateBlock kind="empty" title={t(every.length === 0 ? 'web.library.empty' : 'web.library.emptyFilter')} />
      ) : (
        <LibraryGrid photos={shown} hrefOf={hrefOf} />
      )}
      {photos.length > shown.length ? (
        <Button variant="secondary" size="sm" onClick={() => setCount((c) => c + LIBRARY_PAGE)}>
          {t('web.library.more', { count: photos.length - shown.length })}
        </Button>
      ) : null}
    </section>
  );
}

function LibraryGrid({ photos, hrefOf }: { photos: LibraryPhoto[]; hrefOf: HrefOf }) {
  const api = useApiClient();
  const ids = photos.map((p) => p.assetId);
  // A photo that cannot be read (removed meanwhile) shows without statuses instead of failing the grid.
  const assets = useQuery({
    queryKey: ['media.get', 'library', [...ids].sort().join(',')],
    queryFn: async () => {
      const got = await Promise.allSettled(ids.map((id) => api.api('media.get', { path: { media_id: id } })));
      return new Map(got.flatMap((r, i) => (r.status === 'fulfilled' ? [[ids[i]!, r.value] as const] : [])));
    },
    refetchInterval: (q) =>
      [...(q.state.data?.values() ?? [])].some((a) => a.redaction_status === 'pending' || a.scan_status === 'pending') ? 3_000 : false,
  });
  return (
    <ul className="cpw-lib-grid" data-testid="library-grid">
      {photos.map((p) => (
        <li key={p.assetId}>
          <LibraryTile
            photo={p}
            asset={assets.data?.get(p.assetId) ?? null}
            loading={assets.isPending}
            hrefOf={hrefOf}
            onDecided={() => void assets.refetch()}
          />
        </li>
      ))}
    </ul>
  );
}

function LibraryTile({
  photo,
  asset,
  loading,
  hrefOf,
  onDecided,
}: {
  photo: LibraryPhoto;
  asset: MediaAsset | null;
  loading: boolean;
  hrefOf: HrefOf;
  onDecided: () => void;
}) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { role } = useActiveBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const chips = asset ? chipsOf(t, asset) : [];
  const mayDecide = providerMay(role, 'provider.portfolio_update') && asset?.redaction_status === 'suggested';

  const decide = async (decision: 'apply_suggestions' | 'not_needed') => {
    setBusy(true);
    setError(null);
    try {
      await api.api('media.redaction_decide', { path: { media_id: photo.assetId }, body: { decision } });
      void queryClient.invalidateQueries({ queryKey: ['media.get'] });
      onDecided();
    } catch {
      setError('web.library.decideFailed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      className="cpw-lib-tile"
      data-asset={photo.assetId}
      aria-label={t('web.library.photoOf', { name: photo.uses[0]?.title ?? '' })}
    >
      <div className="cpw-lib-thumb">
        {photo.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed image of the business's own photo
          <img src={photo.thumb} alt="" loading="lazy" />
        ) : (
          <Icon name="image" size={28} />
        )}
      </div>
      <div className="cpw-lib-body">
        <div className="cpw-lib-chips" aria-busy={loading || undefined}>
          {chips.map((c) => (
            <StatusChip key={c.label} label={c.label} tone={c.tone} />
          ))}
        </div>
        <ul className="cpw-lib-uses" aria-label={t('web.library.usedIn')}>
          {photo.uses.map((u) => (
            <li key={`${u.kind}:${u.id}`}>
              <Link
                href={u.kind === 'showcase' ? hrefOf({ tab: null, i: u.id }) : hrefOf({ tab: 'posts', p: u.id })}
                className="cpw-link"
                replace
              >
                {t(u.kind === 'showcase' ? 'web.library.inShowcase' : 'web.library.inPost')} <bdi>{u.title}</bdi>
              </Link>
            </li>
          ))}
        </ul>
        {mayDecide ? (
          <div className="cpw-lib-actions">
            <Button size="sm" variant="primary" loading={busy} onClick={() => void decide('apply_suggestions')}>
              {t('web.library.blur')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide('not_needed')}>
              {t('web.library.keep')}
            </Button>
          </div>
        ) : null}
        {error ? (
          <p className="cpw-error" role="alert">
            {t(error)}
          </p>
        ) : null}
      </div>
    </article>
  );
}

/** The statuses a photo shows: only what needs attention or tells the customer's answer. */
export function chipsOf(t: Translate, a: MediaAsset): { label: string; tone: StatusTone }[] {
  const out: { label: string; tone: StatusTone }[] = [];
  if (a.status !== 'active' || a.scan_status === 'infected' || a.scan_status === 'failed')
    out.push({ label: t('web.library.state.blocked'), tone: 'danger' });
  else if (a.scan_status === 'pending') out.push({ label: t('web.library.state.scanning'), tone: 'neutral' });
  if (a.redaction_status === 'suggested') out.push({ label: t('web.library.state.suggested'), tone: 'signal' });
  else if (a.redaction_status === 'pending') out.push({ label: t('provider.photos.check.blurring'), tone: 'neutral' });
  else if (a.redaction_status === 'completed') out.push({ label: t('provider.photos.check.blurred'), tone: 'success' });
  else if (a.redaction_status === 'failed') out.push({ label: t('web.portfolio.blurFailed'), tone: 'danger' });
  if (a.consent_status !== 'not_required')
    out.push({
      label: t(`web.portfolio.consent.${a.consent_status}`),
      tone: a.consent_status === 'granted' ? 'success' : a.consent_status === 'withdrawn' ? 'danger' : 'accent',
    });
  if (out.length === 0) out.push({ label: t('web.library.state.ok'), tone: 'success' });
  return out;
}
