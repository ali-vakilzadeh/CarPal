'use client';
// The Summary tab of the reviews page (PP10.T2; P-REV-03): the AI summary of the published reviews of a period
// (ai.review_insights, P+, a 202 job): how many, the average, what customers praise and complain about, and
// suggestions. It runs only on request and stays for a few minutes while another tab is open. The server may refuse it: the business has
// not agreed to AI using its data (CONSENT_REQUIRED; the notice leads to Settings › Consents), it is not in the
// plan (ENTITLEMENT_REQUIRED), or AI is off (aiOff). The other widgets of P-REV-03 (rating trend, volume, response rate and time, ratings per
// category) have no operation and are not computed from the paged list, which would show wrong numbers.
import { StateBlock, StatusChip } from '@carpal/business-ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { aiOff, runInsightJob } from '@/features/requests';
import { ConsentLink } from '@/features/settings';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import { PERIODS, periodOf, summaryOf, type Period, type Sentiment } from './follow-up-model';

const SENTIMENTS: readonly Sentiment[] = ['positive', 'negative', 'neutral'];

export function SummaryTab({ orgId }: { orgId: string }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const [days, setDays] = useState<Period>(90);
  const q = useQuery({
    queryKey: ['provider.review_summary', orgId, days],
    queryFn: async () => {
      const period = periodOf(days, Date.now());
      const insight = await runInsightJob(api, () => api.api('ai.review_insights', { path: { org_id: orgId }, body: period }));
      return { period, summary: summaryOf(insight) };
    },
    // Only by the button: each run counts against the plan's AI use.
    enabled: false,
    staleTime: Infinity,
    retry: false,
  });
  const consent = q.error instanceof ApiProblem && q.error.code === 'CONSENT_REQUIRED';
  const plan = q.error instanceof ApiProblem && q.error.code === 'ENTITLEMENT_REQUIRED';
  const off = q.isError && aiOff(q.error);
  const s = q.data?.summary;
  return (
    <div className="cpw-stack-sm" data-testid="review-summary">
      <p className="cpw-text">{t('web.reviews.summary.intro')}</p>
      <div className="cpw-inline-buttons" role="group" aria-label={t('web.reviews.summary.period')}>
        {PERIODS.map((n) => (
          <Chip key={n} selected={n === days} onClick={() => setDays(n)}>
            {t('web.reviews.summary.days', { count: n })}
          </Chip>
        ))}
      </div>
      <div>
        <Button variant={q.data ? 'secondary' : 'primary'} loading={q.isFetching} onClick={() => void q.refetch()}>
          {t(q.data ? 'web.reviews.summary.again' : 'web.reviews.summary.make')}
        </Button>
      </div>
      <p className="cpw-caption" role="status">
        {q.isFetching ? t('web.reviews.summary.running') : null}
      </p>
      {q.isError && !q.isFetching ? (
        <Banner
          tone={consent || plan || off ? 'info' : 'warn'}
          text={t(`web.reviews.summary.${consent ? 'consent' : plan ? 'plan' : off ? 'off' : 'failed'}`)}
        >
          {consent ? <ConsentLink /> : null}
        </Banner>
      ) : null}
      {q.data && !s ? <Banner tone="warn" text={t('web.reviews.summary.none')} /> : null}
      {q.data && s?.reviews === 0 ? <StateBlock kind="empty" title={t('web.reviews.summary.noReviews')} /> : null}
      {q.data && s && s.reviews > 0 ? (
        <article className="cpw-stack-sm" aria-label={t('web.reviews.summary.title')} data-testid="summary-result">
          <span className="cpw-badges">
            <StatusChip label={t('web.reviews.summary.ai')} tone="accent" />
            <span className="cpw-caption">
              {t('web.reviews.summary.range', { from: f.calendarDate(q.data.period.from), to: f.calendarDate(q.data.period.to) })}
            </span>
          </span>
          <p className="cpw-label">
            {t('web.reviews.summary.count', { count: s.reviews })}
            {s.average !== null
              ? ` · ${t('web.reviews.summary.average', { value: f.number(s.average, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}`
              : null}
          </p>
          {SENTIMENTS.filter((k) => s.themes[k].length).map((k) => (
            <section key={k} className="cpw-stack-xs" aria-labelledby={`summary-${k}`}>
              <h2 id={`summary-${k}`} className="cpw-req-section-title">
                {t(`web.reviews.summary.themes.${k}`)}
              </h2>
              <ul className="cpw-rev-themes">
                {s.themes[k].map((x) => (
                  <li key={x.label}>
                    <bdi>{x.label}</bdi> <span className="cpw-caption">{t('web.reviews.summary.mentions', { count: x.count })}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {s.suggestions.length ? (
            <section className="cpw-stack-xs" aria-labelledby="summary-suggestions">
              <h2 id="summary-suggestions" className="cpw-req-section-title">
                {t('web.reviews.summary.suggestions')}
              </h2>
              <ul className="cpw-rev-themes">
                {s.suggestions.map((x) => (
                  <li key={x} dir="auto">
                    {x}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </article>
      ) : null}
    </div>
  );
}
