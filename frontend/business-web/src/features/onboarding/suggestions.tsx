'use client';
// AI suggestions in steps 3 and 4 (PP3b; Docs/54 §2.2, P-ONB-03/04): the capabilities or vehicles ai.profile_helper
// proposed, stored by the backend as source 'ai_suggested', status 'pending_provider_approval'. A pending suggestion
// is not public and not counted, and it is never listed among what the business offers; only the owner's Approve
// (provider.gated_decide) makes it active. The list shows whatever is pending, also suggestions asked for in CarPal
// Workshop. "Suggest from my work" asks for new ones: the helper needs the AI analysis consent, the feature flag and
// the plan's AI tools; without them the owner gets a calm notice and the step goes on as before.
import type { Capability, Coverage } from '@carpal/api-contracts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ds/badge';
import { Button } from '@/components/ds/button';
import { ApiProblem, decideOutcome } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { ConsentLink } from '@/features/settings';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { useCatalog, useCatalogChanged } from './catalog';
import { pendingRows } from './model';

const POLL_MS = 2_000;
const POLL_MAX = 30;

type Kind = 'capabilities' | 'coverage';
type Ask = 'idle' | 'working' | MessageKey;

/** The notice for a refused or failed request for suggestions. */
export function askProblem(err: unknown): MessageKey {
  const code = err instanceof ApiProblem ? err.code : null;
  if (code === 'CONSENT_REQUIRED') return 'web.onboarding.suggestions.needConsent';
  if (code === 'ENTITLEMENT_REQUIRED') return 'web.onboarding.suggestions.needPlan';
  if (code === 'RATE_LIMITED') return 'web.onboarding.suggestions.tooMany';
  if (code === 'FEATURE_DISABLED' || (err instanceof ApiProblem && err.status === 404)) return 'web.onboarding.suggestions.unavailable';
  return 'web.onboarding.suggestions.failed';
}

export function Suggestions({
  orgId,
  kind,
  canAsk = true,
  askedNotice,
  onAsked,
  loadError,
}: {
  orgId: string;
  kind: Kind;
  /** False where another list on the page has the button (Insights): nothing is shown while nothing waits. */
  canAsk?: boolean;
  /** Said after every finished request instead of "No new suggestions", where the page lists other kinds too. */
  askedNotice?: MessageKey;
  onAsked?: () => Promise<unknown>;
  /** Said when the list could not be read (Insights); the set-up steps show their own list's error. */
  loadError?: MessageKey;
}) {
  const t = useT();
  const api = useApiClient();
  const op = kind === 'capabilities' ? 'provider.capabilities_list' : 'provider.coverage_list';
  const rows = useCatalog(op, orgId);
  const changed = useCatalogChanged();
  const [ask, setAsk] = useState<Ask>('idle');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const pending = pendingRows<Capability | Coverage>(rows.data ?? []);

  const suggest = async () => {
    setAsk('working');
    const before = pending.length;
    try {
      let job = await api.api('ai.profile_helper', { path: { org_id: orgId } });
      for (let i = 0; i < POLL_MAX && (job.status === 'queued' || job.status === 'running'); i++) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (!alive.current) return;
        job = await api.api('jobs.get', { path: { job_id: job.id } });
      }
      if (!alive.current) return;
      if (job.status !== 'succeeded')
        return setAsk(job.status === 'failed' ? 'web.onboarding.suggestions.failed' : 'web.onboarding.suggestions.slow');
      await changed('provider.capabilities_list', 'provider.coverage_list');
      await onAsked?.();
      const now = await rows.refetch();
      if (askedNotice) return setAsk(askedNotice);
      setAsk(pendingRows<Capability | Coverage>(now.data ?? []).length > before ? 'idle' : 'web.onboarding.suggestions.none');
    } catch (err) {
      if (!alive.current) return;
      console.warn('AI suggestions not made', err);
      setAsk(askProblem(err));
    }
  };

  const unread = !!loadError && rows.isError && !rows.data;
  if (!canAsk && pending.length === 0 && !unread) return null;
  return (
    <section className="cpw-onb-card cpw-onb-form" aria-labelledby={`onb-suggest-${kind}`}>
      <h2 id={`onb-suggest-${kind}`} className="cpw-onb-section-title">
        {t('web.onboarding.suggestions.title')}
      </h2>
      <p className="cpw-text-caption m-0">{t('web.onboarding.suggestions.intro')}</p>
      {pending.length ? (
        <ul className="cpw-onb-jobs" aria-label={t('web.onboarding.suggestions.listLabel')}>
          {pending.map((row) =>
            kind === 'capabilities' ? (
              <SuggestionRow key={row.id} orgId={orgId} kind={kind} id={row.id} label={<CapabilityName c={row as Capability} />} />
            ) : (
              <SuggestionRow key={row.id} orgId={orgId} kind={kind} id={row.id} label={<VehicleName c={row as Coverage} />} />
            ),
          )}
        </ul>
      ) : null}
      {unread && loadError ? (
        <p className="cpw-error-text" role="alert">
          {t(loadError)}
        </p>
      ) : null}
      {ask !== 'idle' && ask !== 'working' ? (
        <p className="cpw-text-caption m-0" role="status">
          {t(ask)}
          {ask === 'web.onboarding.suggestions.needConsent' ? (
            <>
              {' '}
              <ConsentLink />
            </>
          ) : null}
        </p>
      ) : null}
      {canAsk ? (
        <div>
          <Button size="sm" icon="spark" loading={ask === 'working'} onClick={() => void suggest()}>
            {t('web.onboarding.suggestions.ask')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function SuggestionRow({ orgId, kind, id, label }: { orgId: string; kind: Kind; id: string; label: ReactNode }) {
  const t = useT();
  const api = useApiClient();
  const changed = useCatalogChanged();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision);
    setProblem(null);
    try {
      await api.api('provider.gated_decide', { path: { org_id: orgId, collection: kind, record_id: id }, body: { decision } });
    } catch (err) {
      // Already decided elsewhere (INVALID_TRANSITION): the refreshed list shows where it went.
      const outcome = decideOutcome(err);
      if (outcome !== 'gone') {
        console.warn('suggestion not decided', err);
        setProblem(outcome === 'readOnly' ? 'web.insights.decide.readOnly' : 'web.onboarding.suggestions.decideFailed');
      }
    } finally {
      await changed(kind === 'capabilities' ? 'provider.capabilities_list' : 'provider.coverage_list');
      setBusy(null);
    }
  };
  return (
    <li className="cpw-onb-job">
      <span className="cpw-onb-job-body">
        <span className="cpw-text-body">{label}</span>
        <span>
          <Badge tone="accent" icon="spark">
            {t('web.onboarding.suggestions.pending')}
          </Badge>
        </span>
        {problem ? (
          <span className="cpw-error-text" role="alert">
            {t(problem)}
          </span>
        ) : null}
      </span>
      <Button size="sm" variant="primary" loading={busy === 'approve'} disabled={busy === 'reject'} onClick={() => void decide('approve')}>
        {t('web.onboarding.suggestions.approve')}
      </Button>
      <Button size="sm" variant="ghost" loading={busy === 'reject'} disabled={busy === 'approve'} onClick={() => void decide('reject')}>
        {t('web.onboarding.suggestions.reject')}
      </Button>
    </li>
  );
}

/** A node's name once its list is loaded (the id never shows; an unknown node shows a placeholder). */
function useNodeName(type: Parameters<typeof useTaxonomyNodes>[0], parent: string | null | undefined, id: string | null | undefined) {
  const nodes = useTaxonomyNodes(type, parent ?? null, !!id && (type === 'service_system' || type === 'vehicle_brand' || !!parent));
  return id ? (nodes.data?.find((n) => n.id === id)?.name.text ?? null) : null;
}

/** "Repair area · repair · make · model · series", as far as the skill names them. */
export function CapabilityName({ c }: { c: Capability }) {
  const t = useT();
  const system = useNodeName('service_system', null, c.service_system_node_id);
  const task = useNodeName('service_task', c.service_system_node_id, c.service_task_node_id);
  const brand = useNodeName('vehicle_brand', null, c.brand_node_id);
  const model = useNodeName('vehicle_model', c.brand_node_id, c.model_node_id);
  const series = useNodeName('vehicle_series', c.model_node_id, c.series_node_id);
  const parts = [system ?? t('web.onboarding.suggestions.unknown'), task, brand, model, series].filter((x): x is string => !!x);
  return <>{parts.join(' · ')}</>;
}

function VehicleName({ c }: { c: Coverage }) {
  const t = useT();
  const brand = useNodeName('vehicle_brand', null, c.brand_node_id);
  const model = useNodeName('vehicle_model', c.brand_node_id, c.model_node_id);
  const series = useNodeName('vehicle_series', c.model_node_id, c.series_node_id);
  const parts = [brand ?? t('web.onboarding.suggestions.unknown'), model, series].filter((x): x is string => !!x);
  return <>{parts.join(' · ')}</>;
}
