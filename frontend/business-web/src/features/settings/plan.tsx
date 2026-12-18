'use client';
// Settings › Plan (PP12.T3; PU-P02): the plan of the business with its trial, what it uses, the plans side by side
// and the owner's request for another one. CarPal assigns plans, limits and trials, so nothing is chosen or paid here.
// The contract has no list of one's requests (PU-BR-03): after sending, the page says "Request sent" without a history.
import type { Plan, Subscription } from '@carpal/api-contracts';
import { StatusChip, type StatusTone } from '@carpal/business-ui';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Meter } from '@/components/ds/meter';
import { TextField } from '@/components/ds/text-field';
import { isRefused, trialDaysLeft } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { ReadState } from './parts';
import { compareRows, entitled, planRuns, requestablePlans, teamLimit, type Entitled } from './settings-model';

const MAX_NOTE = 1000;
const TONE: Record<Subscription['status'], StatusTone> = { trial: 'accent', active: 'success', expired: 'signal', cancelled: 'neutral' };

function usePlanName() {
  const t = useT();
  return (p: Pick<Plan, 'plan_key'>) =>
    t(
      p.plan_key === 'provider_basic' || p.plan_key === 'provider_pro'
        ? `web.settings.plan.names.${p.plan_key}`
        : 'web.settings.plan.names.other',
    );
}

export function PlanTab({ orgId, owner }: { orgId: string; owner: boolean }) {
  const t = useT();
  const read = useApiQuery('subscription.org_get', { path: { org_id: orgId } });
  const list = useApiQuery('plans.list', { query: { audience: 'provider' } }, { staleTime: 10 * 60_000 });
  const none = read.error?.status === 404;
  const sub = none ? null : read.data;
  const plans = list.data?.items;
  const ready = !!plans && sub !== undefined;

  return (
    <div className="cpw-stack">
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-set-plan">
        <h2 id="cpw-set-plan" className="cpw-onb-section-title">
          {t('web.settings.plan.current')}
        </h2>
        {sub ? (
          <CurrentPlan sub={sub} />
        ) : none ? (
          <p className="cpw-text">{t('web.settings.plan.none')}</p>
        ) : (
          <ReadState
            failed={read.isError}
            title={t('web.settings.plan.current')}
            errorText={t('web.settings.plan.failed')}
            retry={read.refetch}
          />
        )}
      </section>
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-set-compare">
        <h2 id="cpw-set-compare" className="cpw-onb-section-title">
          {t('web.settings.plan.compare')}
        </h2>
        {ready ? (
          <Comparison plans={plans} sub={sub} />
        ) : (
          <ReadState
            failed={list.isError || read.isError}
            title={t('web.settings.plan.compare')}
            errorText={t('web.settings.plan.listFailed')}
            retry={() => Promise.all([list.refetch(), read.refetch()])}
          />
        )}
      </section>
      {!owner ? (
        <p className="cpw-caption">{t('web.settings.plan.ownerOnly')}</p>
      ) : ready ? (
        <PlanRequest orgId={orgId} plans={requestablePlans(plans, sub)} />
      ) : null}
    </div>
  );
}

function CurrentPlan({ sub }: { sub: Subscription }) {
  const t = useT();
  const f = useFormat();
  const planName = usePlanName();
  const [now] = useState(() => Date.now());
  const days = trialDaysLeft(sub, now);
  // The server keeps a trial past its end as 'trial' until the daily job moves the business to the basic plan.
  const ended = sub.status === 'trial' && !!sub.trial_ends_at && Date.parse(sub.trial_ends_at) <= now;
  const parts = entitled(sub.effective_entitlements, 'max_inventory_items');
  const dates = [
    t('web.settings.plan.since', { date: f.date(sub.started_at, 'dateShort') }),
    sub.status === 'trial' &&
      !ended &&
      sub.trial_ends_at &&
      t('web.settings.plan.trialEnds', { date: f.date(sub.trial_ends_at, 'dateShort') }),
    sub.expires_at && t('web.settings.plan.ends', { date: f.date(sub.expires_at, 'dateShort') }),
  ].filter(Boolean);
  return (
    <>
      <div className="cpw-badges">
        <strong className="cpw-label">{planName(sub.plan)}</strong>
        <StatusChip
          label={t(ended ? 'web.settings.plan.status.trialEnded' : `web.settings.plan.status.${sub.status}`)}
          tone={ended ? 'signal' : TONE[sub.status]}
        />
        {days !== null ? <span className="cpw-caption">{t('web.settings.plan.daysLeft', { count: days })}</span> : null}
      </div>
      <p className="cpw-caption">{dates.join(' · ')}</p>
      {ended ? <Banner tone="warn" title={t('web.settings.plan.trialEndedTitle')} text={t('web.settings.plan.trialEnded')} /> : null}
      <h3 className="cpw-label">{t('web.settings.plan.usage')}</h3>
      <Usage label={t('web.settings.plan.users')} used={sub.usage.users} max={teamLimit(sub).max} />
      {parts === null || (typeof parts === 'number' && parts > 0) ? (
        <Usage label={t('web.settings.plan.parts')} used={sub.usage.active_inventory_items} max={parts} />
      ) : null}
    </>
  );
}

function Usage({ label, used = 0, max }: { label: string; used?: number; max: number | null }) {
  const t = useT();
  const f = useFormat();
  const text =
    max === null
      ? t('web.settings.plan.noLimit', { used: f.number(used) })
      : t('web.settings.plan.of', { used: f.number(used), max: f.number(max) });
  return (
    <div className="cpw-stack-xs cpw-set-usage">
      <span className="cpw-set-usagehead">
        <span className="cpw-text">{label}</span>
        <span className="cpw-caption">{text}</span>
      </span>
      {max === null ? null : (
        <Meter
          value={max > 0 ? Math.min(100, (used / max) * 100) : 100}
          label={label}
          valueText={text}
          tone={used >= max ? 'signal' : 'accent'}
        />
      )}
    </div>
  );
}

function Comparison({ plans, sub }: { plans: readonly Plan[]; sub: Subscription | null }) {
  const t = useT();
  const f = useFormat();
  const planName = usePlanName();
  const rows = compareRows(plans, sub);
  const yours = planRuns(sub);
  const value = (v: Entitled) =>
    v === null
      ? t('web.settings.plan.unlimited')
      : typeof v === 'number'
        ? f.number(v)
        : t(v ? 'web.settings.plan.yes' : 'web.settings.plan.no');
  return (
    <>
      <div className="cpw-set-tablewrap">
        <table className="cpw-set-table" aria-labelledby="cpw-set-compare">
          <thead>
            <tr>
              <th scope="col">{t('web.settings.plan.feature')}</th>
              {yours ? <th scope="col">{t('web.settings.plan.yours')}</th> : null}
              {plans.map((p) => (
                <th scope="col" key={p.id}>
                  {planName(p)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{t(`web.settings.plan.ent.${r.key}`)}</th>
                {yours ? (
                  <td>
                    {value(r.mine)}
                    {r.override ? <span className="cpw-caption cpw-set-sub">{t('web.settings.plan.override')}</span> : null}
                  </td>
                ) : null}
                {r.plans.map((v, i) => (
                  <td key={plans[i]!.id}>{value(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.some((r) => r.override) ? <p className="cpw-caption">{t('web.settings.plan.overrideNote')}</p> : null}
    </>
  );
}

function PlanRequest({ orgId, plans }: { orgId: string; plans: readonly Plan[] }) {
  const t = useT();
  const api = useApiClient();
  const planName = usePlanName();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const ask = async (plan: Plan) => {
    const text = note.trim();
    setBusy(plan.id);
    setError(null);
    try {
      await api.api('subscription.change_request', {
        path: { org_id: orgId },
        body: { plan_key: plan.plan_key, ...(text ? { note: text } : {}) },
      });
      setSent(true);
    } catch (err) {
      // One open request is enough: the server already has it.
      if (err instanceof ApiProblem && err.code === 'DUPLICATE') setSent(true);
      else setError(isRefused(err) ? 'web.settings.plan.ownerOnly' : 'web.settings.plan.requestFailed');
    } finally {
      setBusy(null);
    }
  };

  if (!plans.length) return null;
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-set-request">
      <h2 id="cpw-set-request" className="cpw-onb-section-title">
        {t('web.settings.plan.requestTitle')}
      </h2>
      {sent ? (
        <p className="cpw-text" role="status">
          {t('web.settings.plan.sent')}
        </p>
      ) : (
        <>
          <p className="cpw-text">{t('web.settings.plan.requestText')}</p>
          <TextField
            multiline
            rows={3}
            maxLength={MAX_NOTE}
            label={t('web.settings.plan.note')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {error ? (
            <p className="cpw-error" role="alert">
              {t(error)}
            </p>
          ) : null}
          <div className="cpw-inline-buttons">
            {plans.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant="secondary"
                loading={busy === p.id}
                disabled={!!busy && busy !== p.id}
                onClick={() => void ask(p)}
              >
                {t('web.settings.plan.request', { plan: planName(p) })}
              </Button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
