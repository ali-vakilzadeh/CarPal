'use client';
// The Skills tab (PP11.T2; P-INS-02): the active skills, the best proven first, and the chosen one with its level,
// rating, badge, the rule behind them (Docs/54) and its evidence. Level, count and badge eligibility are the server's.
// The rule is told as text; no "points to the next level" is computed here, since the count alone does not give it.
// Evidence the AI linked (pending_approval) counts only after the owner confirms it (provider.gated_decide).
// Not shown: a trend per skill, which no operation gives.
import type { Capability, CapabilityEvidence } from '@carpal/api-contracts';
import { StateBlock, StatusChip } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ds/badge';
import { Button, buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { CapabilityName, useCatalog } from '@/features/onboarding';
import { periodOf } from '@/features/reviews';
import { sectionPath } from '@/features/shell';
import { decideOutcome, type DecideOutcome } from '@/lib/api/problem';
import { useApiClient, useApiInfiniteQuery, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import { LIMIT, badgeFor, evidenceTarget, skillsOf } from './insights-model';

export function SkillsTab({
  orgId,
  chosen,
  listHref,
  planHref,
}: {
  orgId: string;
  chosen: string | null;
  listHref: string;
  planHref: string;
}) {
  const t = useT();
  const locale = useLocale();
  const q = useCatalog('provider.capabilities_list', orgId);
  const skills = skillsOf(q.data ?? []);
  const skill = skills.find((c) => c.id === chosen) ?? null;

  if (!q.data)
    return q.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.insights.tabs.skills')} />
    ) : (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t('web.insights.skills.loadError')}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  return (
    <div className={chosen ? 'cpw-req-split has-detail' : 'cpw-req-split'}>
      <div className="cpw-req-master">
        {skills.length === 0 ? (
          <StateBlock
            kind="empty"
            headingLevel={2}
            title={t('web.insights.skills.empty')}
            text={t('web.insights.skills.emptyText')}
            action={
              <Link href={`${sectionPath(locale, 'profile')}?tab=services`} className={buttonClass({ variant: 'secondary' })}>
                {t('web.insights.heatmap.addServices')}
              </Link>
            }
          />
        ) : (
          <ul className="cpw-req-list" data-testid="skill-list">
            {skills.map((c) => (
              <li key={c.id}>
                <Link
                  href={`${listHref}&c=${encodeURIComponent(c.id)}`}
                  className={c.id === chosen ? 'cpw-rev-approval is-selected' : 'cpw-rev-approval'}
                  aria-current={c.id === chosen ? 'true' : undefined}
                  replace
                >
                  <span className="cpw-stack-xs cpw-rev-approval-body">
                    <bdi className="cpw-label">
                      <CapabilityName c={c} />
                    </bdi>
                    <span className="cpw-caption">
                      {t(`web.insights.skills.levels.${c.confidence_level}`)} ·{' '}
                      {t('web.insights.skills.evidenceCount', { count: c.evidence_count })}
                    </span>
                  </span>
                  <Icon name="next" size={20} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <section className="cpw-req-pane" aria-label={t('web.insights.skills.detailLabel')}>
        {chosen ? (
          <>
            <Link href={listHref} className="cpw-link cpw-req-close" replace>
              {t('web.insights.skills.close')}
            </Link>
            {skill ? (
              <SkillDetail key={skill.id} orgId={orgId} c={skill} planHref={planHref} />
            ) : (
              <StateBlock kind="empty" headingLevel={2} title={t('web.insights.skills.notFound')} />
            )}
          </>
        ) : skills.length ? (
          <p className="cpw-caption cpw-req-pick">{t('web.insights.skills.pick')}</p>
        ) : null}
      </section>
    </div>
  );
}

function SkillDetail({ orgId, c, planHref }: { orgId: string; c: Capability; planHref: string }) {
  const t = useT();
  const locale = useLocale();
  const next = [
    [sectionPath(locale, 'portfolio'), t('web.insights.skills.addPortfolio')],
    [sectionPath(locale, 'reviews'), t('web.insights.skills.readReviews')],
    [planHref, t('web.insights.skills.seePlan')],
  ] as const;
  return (
    <article className="cpw-req-detail" aria-labelledby="skill-title" data-testid="skill-detail">
      <header className="cpw-stack-xs">
        <h2 id="skill-title" className="cpw-req-title">
          <CapabilityName c={c} />
        </h2>
        {c.public_visibility ? null : <p className="cpw-caption">{t('web.insights.skills.hidden')}</p>}
      </header>
      <dl className="cpw-dash-figures">
        <div>
          <dt className="cpw-caption">{t('web.insights.skills.level')}</dt>
          <dd className="cpw-label">{t(`web.insights.skills.levels.${c.confidence_level}`)}</dd>
        </div>
        <div>
          <dt className="cpw-caption">{t('web.insights.skills.evidence')}</dt>
          <dd className="cpw-label">{t('web.insights.skills.evidenceCount', { count: c.evidence_count })}</dd>
        </div>
        <Rating orgId={orgId} systemId={c.service_system_node_id} />
      </dl>
      <SkillBadge orgId={orgId} c={c} />
      <section className="cpw-stack-xs" aria-labelledby="skill-rules">
        <h3 id="skill-rules" className="cpw-req-section-title">
          {t('web.insights.skills.rulesTitle')}
        </h3>
        <p className="cpw-text">{t('web.insights.skills.rules')}</p>
        <p className="cpw-text">{t('web.insights.skills.rulesLevels')}</p>
      </section>
      <Evidence orgId={orgId} capabilityId={c.id} />
      <section className="cpw-stack-xs" aria-labelledby="skill-next">
        <h3 id="skill-next" className="cpw-req-section-title">
          {t('web.insights.skills.nextTitle')}
        </h3>
        <ul className="cpw-plain-list cpw-stack-xs">
          {next.map(([href, text]) => (
            <li key={href}>
              <Link href={href} className="cpw-link">
                {text}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}

/** The server's average for the skill's repair area over the last 12 months (reviews carry the area, not the repair). */
function Rating({ orgId, systemId }: { orgId: string; systemId: string }) {
  const t = useT();
  const f = useFormat();
  const [now] = useState(() => Date.now());
  const q = useApiQuery('provider.insights_get', { path: { org_id: orgId }, query: periodOf(365, now) });
  const r = q.data?.category_ratings.find((x) => x.node_id === systemId);
  return (
    <div>
      <dt className="cpw-caption">{t('web.insights.skills.rating')}</dt>
      <dd className="cpw-label">
        {r
          ? t('web.insights.skills.ratingValue', {
              value: f.number(Number(r.rating), { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
              count: r.count,
            })
          : q.data
            ? t('web.insights.skills.ratingNone')
            : q.isError
              ? t('provider.today.loadError')
              : '…'}
      </dd>
    </div>
  );
}

function SkillBadge({ orgId, c }: { orgId: string; c: Capability }) {
  const t = useT();
  const q = useApiQuery('badges.list', { path: { org_id: orgId }, query: { limit: LIMIT } });
  const held = badgeFor(q.data?.items ?? [], c);
  const text = !q.data
    ? q.isError
      ? t('provider.today.loadError')
      : '…'
    : held?.status === 'active'
      ? t('web.insights.skills.badgeActive')
      : held
        ? t('web.insights.skills.badgePending')
        : t(c.badge_eligible ? 'web.insights.skills.badgeEligible' : 'web.insights.skills.badgeNone');
  return (
    <section className="cpw-stack-xs" aria-labelledby="skill-badge">
      <h3 id="skill-badge" className="cpw-req-section-title">
        {t('web.insights.skills.badge')}
      </h3>
      <p className="cpw-text">{text}</p>
    </section>
  );
}

type Answer = 'approve' | 'reject';

function Evidence({ orgId, capabilityId }: { orgId: string; capabilityId: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<Answer | 'gone' | null>(null);
  const q = useApiInfiniteQuery('provider.capability_evidence_list', {
    path: { org_id: orgId, capability_id: capabilityId },
    query: { limit: LIMIT },
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  // A count per kind is true only when every page is read.
  const counts = new Map<CapabilityEvidence['evidence_type'], number>();
  if (q.data && !q.hasNextPage)
    for (const e of items) if (e.status === 'active') counts.set(e.evidence_type, (counts.get(e.evidence_type) ?? 0) + 1);
  const decided = async (what: Answer | 'gone') => {
    setNotice(what);
    // The backend works out the level and the count again later, not with the decision; the list shows its latest.
    await Promise.all(
      (['provider.capability_evidence_list', 'provider.capabilities_list'] as const).map((op) =>
        queryClient.invalidateQueries({ queryKey: [op] }),
      ),
    );
  };
  return (
    <section className="cpw-stack-sm" aria-labelledby="skill-evidence">
      <h3 id="skill-evidence" className="cpw-req-section-title">
        {t('web.insights.skills.evidenceTitle')}
      </h3>
      {counts.size ? (
        <p className="cpw-badges">
          {[...counts].map(([type, n]) => (
            <Badge key={type}>{t('web.insights.skills.typeCount', { type: t(`web.insights.skills.type.${type}`), count: n })}</Badge>
          ))}
        </p>
      ) : null}
      <p className="cpw-caption" role="status">
        {notice ? t(notice === 'gone' ? 'web.insights.decide.gone' : `web.insights.skills.decided.${notice}`) : null}
      </p>
      {!q.data ? (
        q.isPending ? (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.insights.skills.evidenceTitle')} />
        ) : (
          <StateBlock
            kind="error"
            title={t('web.insights.skills.evidenceError')}
            action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
          />
        )
      ) : items.length === 0 && !q.hasNextPage ? (
        <p className="cpw-text">{t('web.insights.skills.evidenceEmpty')}</p>
      ) : (
        <ul className="cpw-req-list" data-testid="evidence-list">
          {items.map((e) => (
            <EvidenceRow key={e.id} orgId={orgId} e={e} onDecided={decided} />
          ))}
        </ul>
      )}
      {q.hasNextPage ? (
        <div>
          <Button variant="secondary" size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {t('web.insights.skills.loadMore')}
          </Button>
        </div>
      ) : null}
      {q.isError && q.data ? <p className="cpw-caption">{t('web.insights.skills.evidenceError')}</p> : null}
    </section>
  );
}

function EvidenceRow({
  orgId,
  e,
  onDecided,
}: {
  orgId: string;
  e: CapabilityEvidence;
  onDecided: (what: Answer | 'gone') => Promise<void>;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const api = useApiClient();
  const [busy, setBusy] = useState<Answer | null>(null);
  const [error, setError] = useState<Exclude<DecideOutcome, 'gone'> | null>(null);
  const target = evidenceTarget(e.reference);
  const type = t(`web.insights.skills.type.${e.evidence_type}`);

  const decide = async (decision: Answer) => {
    setBusy(decision);
    setError(null);
    let outcome: Answer | DecideOutcome = decision;
    try {
      await api.api('provider.gated_decide', {
        path: { org_id: orgId, collection: 'evidence', record_id: e.id },
        body: { decision },
      });
    } catch (err) {
      outcome = decideOutcome(err);
    }
    if (outcome === 'readOnly' || outcome === 'failed') setError(outcome);
    else await onDecided(outcome);
    setBusy(null);
  };
  return (
    <li className="cpw-ins-row">
      <span className="cpw-badges">
        {target ? (
          <Link href={`${sectionPath(locale, target.section)}${target.query ? `?${target.query}` : ''}`} className="cpw-link">
            {type}
          </Link>
        ) : (
          <span className="cpw-label">{type}</span>
        )}
        <span className="cpw-caption">{f.calendarDate(e.evidence_date)}</span>
        {e.status === 'revoked' ? <StatusChip label={t('web.insights.skills.revoked')} /> : null}
        {e.status === 'pending_approval' ? (
          <Badge tone="accent" icon="spark">
            {t('web.insights.skills.waiting')}
          </Badge>
        ) : null}
      </span>
      {e.status === 'pending_approval' ? (
        <>
          <p className="cpw-caption">{t('web.insights.skills.pendingText')}</p>
          <div className="cpw-inline-buttons">
            <Button
              size="sm"
              variant="primary"
              loading={busy === 'approve'}
              disabled={busy === 'reject'}
              onClick={() => void decide('approve')}
            >
              {t('web.insights.skills.confirm')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={busy === 'reject'}
              disabled={busy === 'approve'}
              onClick={() => void decide('reject')}
            >
              {t('web.insights.skills.reject')}
            </Button>
          </div>
        </>
      ) : null}
      {error ? (
        <p className="cpw-error-text" role="alert">
          {t(`web.insights.decide.${error}`)}
        </p>
      ) : null}
    </li>
  );
}
