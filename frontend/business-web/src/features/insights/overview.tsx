'use client';
// The Overview tab (PP11.T1; P-INS-01): the skill heatmap (ai.skill_heatmap, rebuilt every night by fixed rules) by
// repair area, repair, make, model or series, and the map and search figures of a period (provider.insights_get).
// The figures nothing counts yet (PRV-BR-21) are listed as not counted, never as 0. The entry's evidence_summary is
// an English note of the rule engine and is not shown; the reason comes from the class.
import type { SkillHeatmapEntry } from '@carpal/api-contracts';
import { StateBlock, StatusChip, type StatusTone } from '@carpal/business-ui';
import Link from 'next/link';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { Meter } from '@/components/ds/meter';
import { durationText } from '@/features/requests';
import { PERIODS, periodOf, type Period } from '@/features/reviews';
import { ConsentLink } from '@/features/settings';
import { sectionPath } from '@/features/shell';
import { useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import { NOT_COUNTED, cellState, heatmapBlock, scopesOf, type CellState } from './insights-model';

const STATE_TONE: Record<CellState, StatusTone> = {
  strong: 'success',
  emerging: 'accent',
  weak: 'signal',
  opportunity: 'accent',
  insufficient: 'neutral',
};

export function OverviewTab({ orgId }: { orgId: string }) {
  return (
    <>
      <Heatmap orgId={orgId} />
      <Figures orgId={orgId} />
    </>
  );
}

function Heatmap({ orgId }: { orgId: string }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const [picked, setPicked] = useState<SkillHeatmapEntry['scope_type'] | null>(null);
  const q = useApiQuery('ai.skill_heatmap', { path: { org_id: orgId } });
  const entries = q.data?.entries ?? [];
  const scopes = scopesOf(entries);
  const scope = picked && scopes.includes(picked) ? picked : scopes[0];
  const block = q.isError && !q.data ? heatmapBlock(q.error) : null;
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="ins-heatmap">
      <h2 id="ins-heatmap" className="cpw-onb-section-title">
        {t('web.insights.heatmap.title')}
      </h2>
      <p className="cpw-text">{t('web.insights.heatmap.intro')}</p>
      {block === 'failed' ? (
        <StateBlock
          kind="error"
          title={t('web.insights.heatmap.failed')}
          action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
        />
      ) : block ? (
        <Banner tone="info" text={t(`web.insights.heatmap.${block}`)}>
          {block === 'consent' ? <ConsentLink /> : null}
        </Banner>
      ) : !q.data ? (
        <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.insights.heatmap.title')} />
      ) : entries.length === 0 ? (
        <StateBlock
          kind="empty"
          title={t('web.insights.heatmap.empty')}
          text={t('web.insights.heatmap.emptyText')}
          action={
            <Link href={`${sectionPath(locale, 'profile')}?tab=services`} className={buttonClass({ variant: 'secondary' })}>
              {t('web.insights.heatmap.addServices')}
            </Link>
          }
        />
      ) : (
        <>
          <div className="cpw-inline-buttons" role="group" aria-label={t('web.insights.heatmap.viewBy')}>
            {scopes.map((s) => (
              <Chip key={s} selected={s === scope} onClick={() => setPicked(s)}>
                {t(`web.insights.heatmap.scope.${s}`)}
              </Chip>
            ))}
          </div>
          <ul className="cpw-ins-heatmap" data-testid="heatmap">
            {entries
              .filter((e) => e.scope_type === scope)
              .map((e) => (
                <HeatmapCell key={`${e.scope_type}:${e.node.id}`} e={e} />
              ))}
          </ul>
          {q.data.generated_at ? (
            <p className="cpw-caption">{t('web.insights.heatmap.generated', { date: f.date(q.data.generated_at, 'dateShort') })}</p>
          ) : null}
        </>
      )}
    </section>
  );
}

function HeatmapCell({ e }: { e: SkillHeatmapEntry }) {
  const t = useT();
  const f = useFormat();
  const state = cellState(e);
  const whole = (v: string) => f.number(Number(v), { maximumFractionDigits: 0 });
  const score = t('web.insights.heatmap.score', { value: whole(e.score) });
  const facts = [
    e.trend ? t(`web.insights.heatmap.trend.${e.trend}`) : null,
    e.rating_trend !== null
      ? t('web.insights.heatmap.ratingTrend', {
          value: f.number(Number(e.rating_trend), { maximumFractionDigits: 1, signDisplay: 'exceptZero' }),
        })
      : null,
    e.repeat_customer_count !== null ? t('web.insights.heatmap.repeat', { count: e.repeat_customer_count }) : null,
    e.local_demand_score !== null ? t('web.insights.heatmap.demand', { value: whole(e.local_demand_score) }) : null,
  ].filter(Boolean);
  return (
    <li className={`cpw-ins-cell is-${state}`}>
      <span className="cpw-badges">
        <bdi className="cpw-label">{e.node.label.text}</bdi>
        <StatusChip label={t(`web.insights.heatmap.state.${state}`)} tone={STATE_TONE[state]} />
      </span>
      <Meter value={Number(e.score)} label={e.node.label.text} valueText={score} tone={state === 'weak' ? 'signal' : 'accent'} />
      <span className="cpw-caption">{[score, ...facts].join(' · ')}</span>
      <p className="cpw-caption">{t(`web.insights.heatmap.why.${state}`)}</p>
    </li>
  );
}

function Figures({ orgId }: { orgId: string }) {
  const t = useT();
  const f = useFormat();
  const [now] = useState(() => Date.now());
  const [days, setDays] = useState<Period>(90);
  const q = useApiQuery('provider.insights_get', { path: { org_id: orgId }, query: periodOf(days, now) });
  const d = q.data;
  const none = t('web.insights.figures.none');
  const rows = d
    ? ([
        ['requests', f.number(d.requests_received)],
        [
          'completion',
          d.completion_rate === null
            ? none
            : t('web.insights.figures.percent', { value: f.number(Number(d.completion_rate) * 100, { maximumFractionDigits: 0 }) }),
        ],
        ['responseTime', d.measured_response_time_minutes === null ? none : durationText(t, d.measured_response_time_minutes)],
        [
          'rating',
          d.overall_rating === null ? none : f.number(Number(d.overall_rating), { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
        ],
        ['reviews', f.number(d.review_count)],
      ] as const)
    : [];
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="ins-figures">
      <h2 id="ins-figures" className="cpw-onb-section-title">
        {t('web.insights.figures.title')}
      </h2>
      <div className="cpw-inline-buttons" role="group" aria-label={t('web.insights.figures.period')}>
        {PERIODS.map((n) => (
          <Chip key={n} selected={n === days} onClick={() => setDays(n)}>
            {t('web.reviews.summary.days', { count: n })}
          </Chip>
        ))}
      </div>
      {d ? (
        <dl className="cpw-dash-figures" data-testid="insight-figures">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt className="cpw-caption">{t(`web.insights.figures.${k}`)}</dt>
              <dd className="cpw-label">{v}</dd>
            </div>
          ))}
        </dl>
      ) : q.isPending ? (
        <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.insights.figures.title')} />
      ) : (
        <StateBlock
          kind="error"
          title={t('web.insights.figures.loadError')}
          action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
        />
      )}
      <div className="cpw-stack-xs" data-testid="not-counted">
        <h3 className="cpw-req-section-title">{t('web.insights.figures.notCountedTitle')}</h3>
        <p className="cpw-caption">{t('web.insights.figures.notCountedText')}</p>
        <ul className="cpw-ins-list">
          {NOT_COUNTED.map((k) => (
            <li key={k}>{t(`web.insights.figures.${k}`)}</li>
          ))}
        </ul>
      </div>
      <Banner tone="plain" title={t('web.insights.figures.walkInTitle')} text={t('web.insights.figures.walkIn')} />
    </section>
  );
}
