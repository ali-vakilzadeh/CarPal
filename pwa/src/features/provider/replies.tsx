'use client';
// PW-RPL-01 Replies (provider plan PW5.T2, T5; mirrors P-REV-01): tabs Reviews · Approvals with counts (the address
// keeps the tab, ?t=; the Comments tab arrives with PW6). Reviews: "Needs a reply" first (the same read as Today's
// counter, so both show one number) or all reviews, as review cards with the stars, the excerpt, the confirmation
// label and the reply state; each opens PW-RPL-02. Approvals (P+): "Do you recognise this customer?" requests with
// the name, the kind of work and the days left; each opens PW-RPL-04. Staff (P*) read the reviews; the approvals tab
// says to ask the owner and does not ask the server (review_approvals.list is P+, PRV-GD-03). One page of 50.
import type { OrgReview, ReviewApprovalView } from '@carpal/api-contracts';
import { ReviewCard, StateBlock, type StatusTone } from '@carpal/business-ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { Icon } from '@/components/ds/icon';
import { SkeletonList } from '@/components/shell/skeleton';
import { useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { Translate } from '@/lib/i18n/keys';
import { useActiveBusiness } from './context';
import { isPlus, workshopPath } from './model';
import {
  LIMIT,
  REPLY_TABS,
  REVIEW_FILTERS,
  approvalWork,
  daysLeft,
  daysSince,
  excerpt,
  isReplyTab,
  isReviewFilter,
  needsReplyFirst,
  replyState,
  reviewsQuery,
  workOf,
  type ReplyTab,
  type ReviewFilter,
} from './replies-model';
import { OpenInWebUi } from './shell';

const LABEL_TONE: Record<OrgReview['label'], StatusTone> = { verified_visit: 'success', approved_by_business_and_carpal: 'accent' };

export function WorkshopReplies() {
  const t = useT();
  const f = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const business = useActiveBusiness();
  const orgId = business.orgId;
  const plus = isPlus(business);
  const tParam = search.get('t');
  const tab: ReplyTab = isReplyTab(tParam) ? tParam : 'reviews';
  const fParam = search.get('f');
  const filter: ReviewFilter = isReviewFilter(fParam) ? fParam : 'needs_reply';
  // The "Needs a reply" read is shared with Today's counter (same arguments, one cache entry).
  const waiting = useApiQuery(
    'reviews.org_list',
    { path: { org_id: orgId }, query: reviewsQuery('needs_reply') },
    { refetchOnWindowFocus: true },
  );
  const all = useApiQuery(
    'reviews.org_list',
    { path: { org_id: orgId }, query: reviewsQuery('all') },
    { enabled: tab === 'reviews' && filter === 'all' },
  );
  const approvals = useApiQuery(
    'review_approvals.list',
    { path: { org_id: orgId }, query: { limit: LIMIT } },
    { enabled: plus, refetchOnWindowFocus: true },
  );

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(search.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ''}`);
  };
  const count = (page: { items: readonly unknown[]; next_cursor: string | null } | undefined) =>
    page && page.items.length > 0 ? `${f.number(page.items.length)}${page.next_cursor ? '+' : ''}` : null;
  const counts: Record<ReplyTab, string | null> = { reviews: count(waiting.data), approvals: plus ? count(approvals.data) : null };
  const refresh = () => {
    void waiting.refetch();
    if (filter === 'all') void all.refetch();
    if (plus) void approvals.refetch();
  };

  return (
    <div className="pwa-ws-page">
      <div className="pwa-ws-page-head">
        <h1 className="pwa-ws-title">{t('provider.replies.title')}</h1>
        <Button size="sm" variant="ghost" icon="refresh" loading={waiting.isRefetching || approvals.isRefetching} onClick={refresh}>
          {t('provider.replies.refresh')}
        </Button>
      </div>
      <nav className="pwa-ws-segments" aria-label={t('provider.replies.tabsLabel')}>
        {REPLY_TABS.map((k) => (
          <button
            key={k}
            type="button"
            className="pwa-ws-segment"
            aria-pressed={k === tab}
            onClick={() => go({ t: k === 'reviews' ? null : k })}
            data-segment={k}
          >
            {t(`provider.replies.tabs.${k}`)}
            {counts[k] ? <span className="pwa-ws-segment-count">{counts[k]}</span> : null}
          </button>
        ))}
      </nav>
      {tab === 'reviews' ? (
        <ReviewsTab
          filter={filter}
          onFilter={(next) => go({ f: next === 'needs_reply' ? null : next })}
          q={filter === 'all' ? all : waiting}
        />
      ) : plus ? (
        <ApprovalsTab q={approvals} />
      ) : (
        <StateBlock kind="empty" title={t('provider.replies.approvals.staff')} />
      )}
    </div>
  );
}

type Page<T> = { items: T[]; next_cursor: string | null };
type Q<T> = { data: Page<T> | undefined; isPending: boolean; isError: boolean; refetch: () => Promise<unknown> };

function ReviewsTab({ filter, onFilter, q }: { filter: ReviewFilter; onFilter: (f: ReviewFilter) => void; q: Q<OrgReview> }) {
  const t = useT();
  const [now] = useState(() => Date.now());
  const items = q.data ? needsReplyFirst(q.data.items) : [];
  return (
    <>
      <div className="pwa-inline-buttons" role="group" aria-label={t('provider.replies.filters.label')}>
        {REVIEW_FILTERS.map((k) => (
          <Chip key={k} selected={k === filter} onClick={() => onFilter(k)}>
            {t(`provider.replies.filters.${k}`)}
          </Chip>
        ))}
      </div>
      {!q.data ? (
        q.isPending ? (
          <SkeletonList count={3} label={t('provider.replies.tabs.reviews')} />
        ) : (
          <StateBlock
            kind="error"
            title={t('provider.replies.loadError')}
            action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
          />
        )
      ) : items.length === 0 ? (
        <StateBlock kind="empty" title={t(`provider.replies.empty.${filter}`)} />
      ) : (
        <ul className="pwa-ws-list" data-testid="review-list">
          {items.map((r) => (
            <li key={r.id}>
              <ReviewItem r={r} now={now} />
            </li>
          ))}
        </ul>
      )}
      {q.data?.next_cursor ? <More /> : null}
    </>
  );
}

function More() {
  const t = useT();
  return (
    <p className="pwa-text-caption m-0">
      {t('provider.replies.more')}{' '}
      <OpenInWebUi path="reviews" className="pwa-link">
        {t('provider.menu.openWebUi')}
      </OpenInWebUi>
    </p>
  );
}

/** The reply-state chip of a card. */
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

function ReviewItem({ r, now }: { r: OrgReview; now: number }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const work = workOf(r);
  return (
    <ReviewCard
      href={workshopPath(locale, `replies/reviews/${encodeURIComponent(r.id)}`)}
      linkAs={Link}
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

function ApprovalsTab({ q }: { q: Q<ReviewApprovalView> }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const [now] = useState(() => Date.now());
  if (!q.data)
    return q.isPending ? (
      <SkeletonList count={2} label={t('provider.replies.tabs.approvals')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('provider.replies.approvalsError')}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (q.data.items.length === 0) return <StateBlock kind="empty" title={t('provider.replies.approvals.empty')} />;
  return (
    <>
      <ul className="pwa-ws-list" data-testid="approval-list">
        {[...q.data.items]
          .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))
          .map((a) => {
            const left = daysLeft(a.due_at, now);
            const work = approvalWork(a.visit_context);
            return (
              <li key={a.review_id}>
                <Link
                  href={workshopPath(locale, `replies/approvals/${encodeURIComponent(a.review_id)}`)}
                  className="pwa-card pwa-ws-job pwa-ws-job-link is-attention"
                >
                  <span className="pwa-stack-xs pwa-ws-job-body">
                    <span className="pwa-text-label">{t('provider.replies.approvals.card')}</span>
                    <span className="pwa-text-body">
                      <bdi>{a.author_display_name}</bdi>
                      {work ? (
                        <>
                          {' · '}
                          <bdi>{work}</bdi>
                        </>
                      ) : null}
                    </span>
                    <span className="pwa-text-caption">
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
      {q.data.next_cursor ? <More /> : null}
    </>
  );
}
