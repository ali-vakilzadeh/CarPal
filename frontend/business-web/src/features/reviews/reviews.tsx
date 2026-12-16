'use client';
// Reviews of the provider Web UI (PP9.T1: P-REV-01 inbox, P-REV-02 detail, P-REV-04 approval request) as a
// master-detail page in the layout of the requests page: the list on the inline-start side, the chosen review or
// approval beside it on wide screens and in its place on narrow ones. The address keeps the tab (?t=approvals), the
// filter (?f=all), the star rating (?stars=) and the chosen item (?r= a review, ?a= an approval by its review id), so
// an item can be linked and reloaded; /provider/reviews/<id> (the Workshop app's link) redirects to ?r=<id>.
// Copied in parts from pwa/src/features/provider/replies.tsx (PW5.T2): tabs with counts, "Needs a reply" first, review
// cards with the stars, the excerpt, the confirmation label and the reply state, approval cards with the name, the kind
// of work and the days left. Added here: the star filter and "Load more" (the Workshop app shows one page and sends
// the rest to this page). P-REV-01 filters without a server filter (Negative, Positive, Verified visit, Approved by the
// business and CarPal, Flagged, Service category) are not offered: filtering a page in the browser would show wrong
// lists. No Comments tab (PW6's comment operations do not exist, PRV-BR-01, -02). Staff (P*) read reviews; the
// approvals tab tells them to ask the owner and does not ask the server (review_approvals.list is P+).
// PP10 adds three tabs: Disputes (?t=disputes&d=<id>, disputes.tsx) and Summary (summary.tsx), both P+, and Invitations
// (invitations.tsx), which staff read too. Summary and Invitations have no chosen item.
import type { Dispute, OrgReview, ReviewApprovalView, ReviewInvitation } from '@carpal/api-contracts';
import { ReviewCard, StateBlock, type StatusTone } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { Icon } from '@/components/ds/icon';
import { SelectField } from '@/components/fields/select-field';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { useApiInfiniteQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { Translate } from '@/lib/i18n/keys';
import { ApprovalPane, type KeptNotes } from './approval';
import { DisputePane, DisputeRow, type KeptAnswers } from './disputes';
import { openDisputeOf } from './follow-up-model';
import { InvitationRow } from './invitations';
import { ReviewDetail, type KeptReplies } from './review-detail';
import {
  LIMIT,
  REPLY_TABS,
  REVIEW_FILTERS,
  STARS,
  approvalWork,
  daysLeft,
  daysSince,
  excerpt,
  isReplyTab,
  isReviewFilter,
  needsReplyFirst,
  replyState,
  reviewsQuery,
  starsOf,
  workOf,
  type ReplyTab,
  type ReviewFilter,
  type Stars,
} from './reviews-model';
import { SummaryTab } from './summary';

const LABEL_TONE: Record<OrgReview['label'], StatusTone> = { verified_visit: 'success', approved_by_business_and_carpal: 'accent' };

/** The address of the page with some query values changed (null removes one); the rest of the query is kept. */
function hrefWith(pathname: string, search: URLSearchParams, patch: Record<string, string | null>): string {
  const next = new URLSearchParams(search.toString());
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

export function ReviewsPage() {
  const t = useT();
  const f = useFormat();
  const pathname = usePathname();
  const search = useSearchParams();
  const business = useActiveBusiness();
  const orgId = business.orgId;
  const queryClient = useQueryClient();
  // Unsaved replies and approval notes, kept while another item, tab or filter is chosen on this page.
  const [keptReplies] = useState<KeptReplies>(() => new Map());
  const [keptNotes] = useState<KeptNotes>(() => new Map());
  const [keptAnswers] = useState<KeptAnswers>(() => new Map());
  const plus = providerMay(business.role, 'review_approvals.list');
  const tParam = search.get('t');
  const tab: ReplyTab = isReplyTab(tParam) ? tParam : 'reviews';
  const fParam = search.get('f');
  const filter: ReviewFilter = isReviewFilter(fParam) ? fParam : 'needs_reply';
  const stars = starsOf(search.get('stars'));
  const chosenReview = tab === 'reviews' ? search.get('r') : null;
  const chosenApproval = tab === 'approvals' && plus ? search.get('a') : null;
  const chosenDispute = tab === 'disputes' && plus ? search.get('d') : null;
  const chosen = chosenReview ?? chosenApproval ?? chosenDispute;

  const reviews = useApiInfiniteQuery(
    'reviews.org_list',
    { path: { org_id: orgId }, query: reviewsQuery(filter, stars) },
    { refetchOnWindowFocus: true, staleTime: 15_000 },
  );
  const approvals = useApiInfiniteQuery(
    'review_approvals.list',
    { path: { org_id: orgId }, query: { limit: LIMIT } },
    { enabled: plus, refetchOnWindowFocus: true, staleTime: 15_000 },
  );
  const approvalItems = approvals.data?.pages.flatMap((p) => p.items) ?? [];
  // Also for the review pane, which links to its open dispute. With organization_id this list is P+.
  const disputes = useApiInfiniteQuery(
    'disputes.mine_list',
    { query: { organization_id: orgId, limit: LIMIT } },
    { enabled: plus, refetchOnWindowFocus: true, staleTime: 15_000 },
  );
  const disputeItems = disputes.data?.pages.flatMap((p) => p.items) ?? [];
  const invitations = useApiInfiniteQuery(
    'review_invitations.org_list',
    { path: { org_id: orgId }, query: { limit: LIMIT } },
    { enabled: tab === 'invitations', refetchOnWindowFocus: true, staleTime: 15_000 },
  );

  const go = (patch: Record<string, string | null>) => hrefWith(pathname, search, patch);
  const count = (k: ReplyTab): string | null => {
    if (k !== 'reviews' && k !== 'approvals') return null;
    if (k === 'approvals') {
      if (!plus || !approvals.data || approvalItems.length === 0) return null;
      return `${f.number(approvalItems.length)}${approvals.hasNextPage ? '+' : ''}`;
    }
    // The reviews count is the number still needing a reply, known only while that list is shown.
    if (filter !== 'needs_reply' || stars || !reviews.data) return null;
    const n = reviews.data.pages.reduce((sum, p) => sum + p.items.length, 0);
    return n > 0 ? `${f.number(n)}${reviews.hasNextPage ? '+' : ''}` : null;
  };
  const refresh = () => {
    void reviews.refetch();
    // The open review too: a colleague's draft then shows beside unsaved words, never over them.
    void queryClient.invalidateQueries({ queryKey: ['reviews.org_get'] });
    if (tab === 'invitations') void invitations.refetch();
    if (!plus) return;
    void approvals.refetch();
    void disputes.refetch();
    void queryClient.invalidateQueries({ queryKey: ['disputes.messages_list'] });
  };

  return (
    <div className="cpw-req-page cpw-rev-page">
      <div className="cpw-req-head">
        <h1 className="cpw-page-title">{t('web.nav.reviews')}</h1>
        <Button
          size="sm"
          variant="ghost"
          icon="refresh"
          loading={[reviews, approvals, disputes, invitations].some((q) => q.isRefetching && !q.isFetchingNextPage)}
          onClick={refresh}
        >
          {t('provider.replies.refresh')}
        </Button>
      </div>
      <div className={chosen ? 'cpw-req-split has-detail' : 'cpw-req-split'}>
        <div className="cpw-req-master">
          <nav className="cpw-req-segments" aria-label={t('web.reviews.tabsLabel')}>
            {REPLY_TABS.map((k) => {
              const n = count(k);
              return (
                <Link
                  key={k}
                  href={go({ t: k === 'reviews' ? null : k, r: null, a: null, d: null })}
                  className="cpw-req-segment"
                  aria-current={k === tab ? 'page' : undefined}
                  data-segment={k}
                  replace
                >
                  {t(k === 'reviews' || k === 'approvals' ? `provider.replies.tabs.${k}` : `web.reviews.tabs.${k}`)}
                  {n ? <span className="cpw-req-segment-count">{n}</span> : null}
                </Link>
              );
            })}
          </nav>
          {tab === 'reviews' ? (
            <ReviewsList q={reviews} filter={filter} stars={stars} chosen={chosenReview} go={go} />
          ) : tab === 'invitations' ? (
            <InvitationsList q={invitations} orgId={orgId} canCancel={providerMay(business.role, 'review_invitations.cancel')} />
          ) : !plus ? (
            <StateBlock kind="empty" title={t(tab === 'approvals' ? 'provider.replies.approvals.staff' : `web.reviews.${tab}.staff`)} />
          ) : tab === 'approvals' ? (
            <ApprovalsList q={approvals} items={approvalItems} chosen={chosenApproval} go={go} />
          ) : tab === 'disputes' ? (
            <DisputesList q={disputes} items={disputeItems} chosen={chosenDispute} go={go} />
          ) : (
            <SummaryTab key={orgId} orgId={orgId} />
          )}
        </div>
        <section className="cpw-req-pane" aria-label={t('web.reviews.detailLabel')}>
          {chosen ? (
            <>
              <Link href={go({ r: null, a: null, d: null })} className="cpw-link cpw-req-close" replace>
                {t('web.reviews.close')}
              </Link>
              {chosenReview ? (
                <ReviewDetail
                  key={`${orgId}:${chosenReview}`}
                  orgId={orgId}
                  reviewId={chosenReview}
                  kept={keptReplies}
                  openDispute={openDisputeOf(disputeItems, chosenReview)}
                  disputeHref={plus ? (id) => go({ t: 'disputes', r: null, d: id }) : null}
                />
              ) : chosenDispute ? (
                <DisputePane
                  key={`${orgId}:${chosenDispute}`}
                  orgId={orgId}
                  disputeId={chosenDispute}
                  known={disputeItems.find((d) => d.id === chosenDispute) ?? null}
                  reviewHref={(id) => go({ t: null, d: null, r: id })}
                  kept={keptAnswers}
                />
              ) : (
                <ApprovalPane
                  key={`${orgId}:${chosenApproval}`}
                  orgId={orgId}
                  reviewId={chosenApproval!}
                  known={approvalItems.find((a) => a.review_id === chosenApproval) ?? null}
                  listHref={go({ a: null })}
                  disputesHref={go({ t: 'disputes', a: null })}
                  kept={keptNotes}
                />
              )}
            </>
          ) : tab === 'reviews' ? (
            <p className="cpw-caption cpw-req-pick">{t('web.reviews.pick')}</p>
          ) : plus && (tab === 'approvals' || tab === 'disputes') ? (
            <p className="cpw-caption cpw-req-pick">{t(tab === 'approvals' ? 'web.reviews.pickApproval' : 'web.reviews.disputes.pick')}</p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

type Paged<T> = {
  data: { pages: { items: T[]; next_cursor: string | null }[] } | undefined;
  isPending: boolean;
  isError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  refetch: () => Promise<unknown>;
  fetchNextPage: () => Promise<unknown>;
};

function More({ q }: { q: Paged<unknown> }) {
  const t = useT();
  return (
    <>
      {q.hasNextPage ? (
        <Button variant="secondary" size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('web.reviews.loadMore')}
        </Button>
      ) : null}
      {q.isError && q.data ? <p className="cpw-caption">{t('provider.replies.loadError')}</p> : null}
    </>
  );
}

function ReviewsList({
  q,
  filter,
  stars,
  chosen,
  go,
}: {
  q: Paged<OrgReview>;
  filter: ReviewFilter;
  stars: Stars | null;
  chosen: string | null;
  go: (patch: Record<string, string | null>) => string;
}) {
  const t = useT();
  const router = useRouter();
  const [now] = useState(() => Date.now());
  // Within each page, so loading more never moves the cards already on screen.
  const items = q.data ? q.data.pages.flatMap((p) => needsReplyFirst(p.items)) : [];
  return (
    <>
      <div className="cpw-rev-filters">
        <div className="cpw-inline-buttons" role="group" aria-label={t('provider.replies.filters.label')}>
          {REVIEW_FILTERS.map((k) => (
            <Chip key={k} selected={k === filter} onClick={() => router.replace(go({ f: k === 'needs_reply' ? null : k }))}>
              {t(`provider.replies.filters.${k}`)}
            </Chip>
          ))}
        </div>
        <StarsFilter stars={stars} go={go} />
      </div>
      {!q.data ? (
        q.isPending ? (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('provider.replies.tabs.reviews')} />
        ) : (
          <StateBlock
            kind="error"
            title={t('provider.replies.loadError')}
            action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
          />
        )
      ) : items.length === 0 && !q.hasNextPage ? (
        <StateBlock kind="empty" title={stars ? t('web.reviews.emptyStars', { count: stars }) : t(`provider.replies.empty.${filter}`)} />
      ) : (
        <ul className="cpw-req-list" data-testid="review-list">
          {items.map((r) => (
            <li key={r.id}>
              <ReviewItem r={r} now={now} href={go({ r: r.id })} selected={r.id === chosen} />
            </li>
          ))}
        </ul>
      )}
      <More q={q} />
    </>
  );
}

function StarsFilter({ stars, go }: { stars: Stars | null; go: (patch: Record<string, string | null>) => string }) {
  const t = useT();
  const router = useRouter();
  return (
    <SelectField
      label={t('web.reviews.stars')}
      value={stars ? String(stars) : ''}
      onChange={(v) => router.replace(go({ stars: v || null }))}
      placeholder={t('web.reviews.anyStars')}
      options={STARS.map((n) => ({ value: String(n), label: t('web.reviews.starsN', { count: n }) }))}
    />
  );
}

/** The reply-state chip of a card (copied from the Workshop app). */
export function replyChip(t: Translate, r: OrgReview, now: number): { text: string; tone: StatusTone; attention?: boolean } {
  switch (replyState(r)) {
    case 'removed':
      return { text: t('provider.replies.card.removed'), tone: 'neutral' };
    case 'draft':
      return { text: t('provider.replies.card.draft'), tone: 'signal', attention: true };
    case 'replied':
      return { text: t('provider.replies.card.replied'), tone: 'success' };
    default: {
      const days = daysSince(r.published_at, now);
      return {
        text: days > 0 ? t('provider.replies.card.noneDays', { count: days }) : t('provider.replies.card.none'),
        tone: 'signal',
        attention: true,
      };
    }
  }
}

function ReviewItem({ r, now, href, selected }: { r: OrgReview; now: number; href: string; selected: boolean }) {
  const t = useT();
  const f = useFormat();
  const work = workOf(r);
  return (
    <ReviewCard
      href={href}
      linkAs={Link}
      className={selected ? 'is-selected' : undefined}
      rating={r.overall_rating}
      ratingText={f.number(r.overall_rating, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
      ratingLabel={t('provider.replies.card.stars', { value: f.number(r.overall_rating) })}
      date={f.date(r.published_at, 'dateShort')}
      excerpt={excerpt(r.title ? `${r.title} — ${r.body}` : r.body)}
      lang={r.content_locale}
      label={{ text: t(`provider.replies.label.${r.label}`), tone: LABEL_TONE[r.label] }}
      meta={[r.author.display_name, work].filter(Boolean).join(' · ')}
      reply={replyChip(t, r, now)}
      marks={r.disputed_by_business ? [t('provider.replies.card.disputed')] : undefined}
    />
  );
}

function ApprovalsList({
  q,
  items,
  chosen,
  go,
}: {
  q: Paged<ReviewApprovalView>;
  items: ReviewApprovalView[];
  chosen: string | null;
  go: (patch: Record<string, string | null>) => string;
}) {
  const t = useT();
  const f = useFormat();
  const [now] = useState(() => Date.now());
  if (!q.data)
    return q.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('provider.replies.tabs.approvals')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('provider.replies.approvalsError')}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (items.length === 0 && !q.hasNextPage) return <StateBlock kind="empty" title={t('provider.replies.approvals.empty')} />;
  return (
    <>
      <ul className="cpw-req-list" data-testid="approval-list">
        {[...items]
          .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))
          .map((a) => {
            const left = daysLeft(a.due_at, now);
            const work = approvalWork(a.visit_context);
            return (
              <li key={a.review_id}>
                <Link
                  href={go({ a: a.review_id })}
                  className={a.review_id === chosen ? 'cpw-rev-approval is-selected' : 'cpw-rev-approval'}
                  aria-current={a.review_id === chosen ? 'true' : undefined}
                >
                  <span className="cpw-stack-xs cpw-rev-approval-body">
                    <span className="cpw-label">{t('provider.replies.approvals.card')}</span>
                    <span className="cpw-text">
                      <bdi>{a.author_display_name}</bdi>
                      {work ? (
                        <>
                          {' · '}
                          <bdi>{work}</bdi>
                        </>
                      ) : null}
                    </span>
                    <span className="cpw-caption">
                      {t('provider.approval.written', { date: f.date(a.submitted_at, 'dateShort') })} ·{' '}
                      {left > 0 ? t('provider.approval.daysLeft', { count: left }) : t('provider.approval.lastDay')}
                    </span>
                  </span>
                  <Icon name="next" size={20} />
                </Link>
              </li>
            );
          })}
      </ul>
      <More q={q} />
    </>
  );
}

function DisputesList({
  q,
  items,
  chosen,
  go,
}: {
  q: Paged<Dispute>;
  items: Dispute[];
  chosen: string | null;
  go: (patch: Record<string, string | null>) => string;
}) {
  const t = useT();
  if (!q.data)
    return q.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.reviews.tabs.disputes')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('web.reviews.disputes.loadError')}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (items.length === 0 && !q.hasNextPage)
    return <StateBlock kind="empty" title={t('web.reviews.disputes.empty')} text={t('web.reviews.disputes.emptyText')} />;
  return (
    <>
      <ul className="cpw-req-list" data-testid="dispute-list">
        {items.map((d) => (
          <li key={d.id}>
            <DisputeRow d={d} href={go({ d: d.id })} selected={d.id === chosen} />
          </li>
        ))}
      </ul>
      <More q={q} />
    </>
  );
}

function InvitationsList({ q, orgId, canCancel }: { q: Paged<ReviewInvitation>; orgId: string; canCancel: boolean }) {
  const t = useT();
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <p className="cpw-text">{t('web.reviews.invitations.intro')}</p>
      <p className="cpw-caption">{t('web.reviews.invitations.later')}</p>
      {!q.data && q.isPending ? (
        <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.reviews.tabs.invitations')} />
      ) : !q.data ? (
        <StateBlock
          kind="error"
          title={t('web.reviews.invitations.loadError')}
          action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
        />
      ) : items.length === 0 && !q.hasNextPage ? (
        <StateBlock kind="empty" title={t('web.reviews.invitations.empty')} />
      ) : (
        <>
          <ul className="cpw-req-list" data-testid="invitation-list">
            {items.map((i) => (
              <li key={i.id}>
                <InvitationRow i={i} orgId={orgId} canCancel={canCancel} />
              </li>
            ))}
          </ul>
          <More q={q} />
        </>
      )}
    </>
  );
}
