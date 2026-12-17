'use client';
// The Improvement plan tab (PP11.T3; P-INS-03): steps from the shop's own figures (reviews without a reply, the usual
// reply time against its own target, and what its profile still misses), each a link to the page that does it. The
// steps are fixed rules, not AI. What customers praise and complain about is the AI summary of the reviews page.
import { StateBlock } from '@carpal/business-ui';
import Link from 'next/link';
import { Button } from '@/components/ds/button';
import { durationText } from '@/features/requests';
import { sectionPath } from '@/features/shell';
import { useApiQuery } from '@/lib/api/query';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { LIMIT, planItems, type PlanItem } from './insights-model';

/** Steps the dashboard's checklist does not name; the others reuse its words (provider.today.finish). */
const OWN_WORDS: readonly PlanItem['key'][] = ['reply_time', 'reviews_received', 'response_rate'];

export function PlanTab({ orgId }: { orgId: string }) {
  const t = useT();
  const locale = useLocale();
  const profile = useApiQuery('provider.profile_get', { path: { org_id: orgId } });
  const reviews = useApiQuery('reviews.org_list', {
    path: { org_id: orgId },
    query: { status: 'published', has_response: false, limit: LIMIT },
  });
  const any = useApiQuery('reviews.org_list', { path: { org_id: orgId }, query: { status: 'published', limit: 1 } });
  const all = [profile, reviews, any];
  const failed = all.some((q) => q.isError && !q.data);
  const ready = all.every((q) => q.data);
  const unanswered = reviews.data?.items.length ?? 0;
  const replyMinutes = profile.data?.measured_response_time_minutes ?? null;
  const items = profile.data
    ? planItems({
        gaps: profile.data.completeness_gaps,
        responseMinutes: replyMinutes,
        responseTarget: profile.data.response_time_target ?? null,
        unanswered,
        hasReviews: !!any.data?.items.length,
      })
    : [];
  const words = (key: PlanItem['key']) =>
    key === 'unanswered'
      ? t(reviews.data?.next_cursor ? 'web.insights.plan.item.unansweredMore' : 'web.insights.plan.item.unanswered', { count: unanswered })
      : t((OWN_WORDS.includes(key) ? `web.insights.plan.item.${key}` : `provider.today.finish.${key}`) as MessageKey);
  const retry = () => all.forEach((q) => void q.refetch());
  return (
    <>
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="ins-plan">
        <h2 id="ins-plan" className="cpw-onb-section-title">
          {t('web.insights.tabs.plan')}
        </h2>
        <p className="cpw-text">{t('web.insights.plan.intro')}</p>
        {failed ? (
          <StateBlock
            kind="error"
            title={t('web.insights.plan.loadError')}
            action={<Button onClick={retry}>{t('common.actions.retry')}</Button>}
          />
        ) : !ready ? (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.insights.tabs.plan')} />
        ) : items.length === 0 ? (
          <StateBlock kind="empty" title={t('web.insights.plan.empty')} text={t('web.insights.plan.emptyText')} />
        ) : (
          <ul className="cpw-req-list" data-testid="plan-items">
            {items.map(({ key, target }) => (
              <li key={key} className="cpw-ins-row">
                <Link href={`${sectionPath(locale, target.section)}${target.query ? `?${target.query}` : ''}`} className="cpw-link">
                  {words(key)}
                </Link>
                <p className="cpw-caption">{t(`web.insights.plan.why.${key}`, { time: durationText(t, replyMinutes ?? 0) })}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="ins-summary">
        <h2 id="ins-summary" className="cpw-onb-section-title">
          {t('web.insights.plan.summaryTitle')}
        </h2>
        <p className="cpw-text">{t('web.insights.plan.summaryText')}</p>
        <p>
          <Link href={`${sectionPath(locale, 'reviews')}?t=summary`} className="cpw-link">
            {t('web.insights.plan.summaryLink')}
          </Link>
        </p>
      </section>
    </>
  );
}
