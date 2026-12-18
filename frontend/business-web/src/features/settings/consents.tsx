'use client';
// Settings › Consents (PP12.T2): the one consent a provider business gives, AI analysis of its data. The owner agrees
// to, confirms or withdraws it; the text in force is always on the page, and its version is what is sent. When a newer
// text comes into force meanwhile (409 POLICY_VERSION_OUTDATED) the page reads it and asks again: it never agrees to a
// text that was not shown. Agreeing and confirming may need a second step.
import type { ConsentRecord } from '@carpal/api-contracts';
import { StatusChip } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { isRefused } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { goToStepUp } from '@/lib/api/step-up';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { ReadState } from './parts';
import { PolicyBody } from './policy-text';
import { activeConsent, AI_CONSENT } from './settings-model';

type Act = 'agree' | 'confirm' | 'withdraw';

function consentError(err: unknown): MessageKey {
  const code = err instanceof ApiProblem ? err.code : null;
  if (code === 'POLICY_VERSION_OUTDATED') return 'web.settings.consents.outdated';
  if (code === 'INVALID_TRANSITION') return 'web.settings.consents.late';
  return isRefused(err) ? 'web.settings.consents.ownerOnly' : 'web.settings.consents.failed';
}

export function ConsentsTab({ orgId, owner }: { orgId: string; owner: boolean }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [now] = useState(() => Date.now());
  const list = useApiQuery('org.consents_list', { path: { org_id: orgId }, query: { consent_type: AI_CONSENT, limit: 50 } });
  const policy = useApiQuery('policy.current', { path: { policy_key: AI_CONSENT } });
  const [busy, setBusy] = useState<Act | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const mine = list.data ? activeConsent(list.data.items, now) : undefined;
  const text = policy.data;

  const send = (act: Act, version: string, consent?: ConsentRecord) => {
    if (!consent)
      return api.api('org.consents_grant', { path: { org_id: orgId }, body: { consent_type: AI_CONSENT, policy_version: version } });
    const path = { org_id: orgId, consent_id: consent.id };
    return act === 'withdraw'
      ? api.api('org.consents_withdraw', { path })
      : api.api('org.consents_confirm', { path, body: { policy_version: version } });
  };
  const run = async (act: Act) => {
    setBusy(act);
    setError(null);
    try {
      await send(act, text?.policy_version ?? '', mine);
      setAsking(false);
    } catch (err) {
      if (goToStepUp(err)) return;
      if (err instanceof ApiProblem && err.code === 'POLICY_VERSION_OUTDATED')
        await queryClient.invalidateQueries({ queryKey: ['policy.current'] });
      setError(consentError(err));
    } finally {
      setBusy(null);
    }
    // The AI answers depend on the consent: they are read again (a summary runs again only on request).
    for (const key of ['org.consents_list', 'ai.skill_heatmap', 'ai.suggestions_list'])
      void queryClient.invalidateQueries({ queryKey: [key] });
    queryClient.removeQueries({ queryKey: ['provider.review_summary'] });
  };

  if (!list.data)
    return (
      <ReadState
        failed={list.isError}
        title={t('web.settings.consents.title')}
        errorText={t('web.settings.consents.loadFailed')}
        retry={list.refetch}
      />
    );

  const confirm = !!mine?.reconsent_required;
  const state = !mine ? 'none' : mine.paused ? 'paused' : confirm ? 'confirm' : 'given';
  const toAccept = !!text && (!mine || confirm);
  const dates = mine
    ? [
        mine.granted_at && t('web.settings.consents.givenOn', { date: f.date(mine.granted_at, 'dateShort') }),
        mine.confirmed_at && t('web.settings.consents.confirmedOn', { date: f.date(mine.confirmed_at, 'dateShort') }),
      ].filter(Boolean)
    : [];
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-set-consent">
      <div className="cpw-badges">
        <h2 id="cpw-set-consent" className="cpw-onb-section-title">
          {t('web.settings.consents.title')}
        </h2>
        <StatusChip label={t(`web.settings.consents.state.${state}`)} tone={state === 'given' ? 'success' : mine ? 'signal' : 'neutral'} />
      </div>
      <p className="cpw-text">{t('web.settings.consents.intro')}</p>
      {dates.length ? <p className="cpw-caption">{dates.join(' · ')}</p> : null}
      {confirm ? <Banner tone="warn" text={t('web.settings.consents.changed')} /> : null}
      {text ? (
        <>
          {confirm && text.change_summary ? (
            <div className="cpw-stack-xs">
              <h3 className="cpw-label">{t('web.settings.consents.whatChanged')}</h3>
              <PolicyBody text={text.change_summary.text} locale={text.change_summary.locale} />
            </div>
          ) : null}
          <div className="cpw-stack-xs">
            <h3 className="cpw-label">{t('web.settings.consents.read')}</h3>
            <p className="cpw-caption">
              {t('web.settings.consents.version', { version: text.policy_version })} ·{' '}
              {t('web.settings.consents.inForce', { date: f.date(text.effective_at, 'dateShort') })}
            </p>
            <div className="cpw-set-text" role="region" aria-label={text.title.text} tabIndex={0}>
              <PolicyBody text={text.body.text} locale={text.body.locale} />
            </div>
          </div>
        </>
      ) : (
        <ReadState
          failed={policy.isError}
          title={t('web.settings.consents.read')}
          errorText={t('web.settings.consents.textFailed')}
          retry={policy.refetch}
        />
      )}
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {!owner ? (
        <p className="cpw-caption">{t('web.settings.consents.ownerOnly')}</p>
      ) : asking && mine ? (
        <div className="cpw-stack-xs">
          <p className="cpw-text">{t('web.settings.consents.withdrawAsk')}</p>
          <div className="cpw-inline-buttons">
            <Button size="sm" variant="danger" loading={busy === 'withdraw'} onClick={() => void run('withdraw')}>
              {t('web.settings.consents.withdrawYes')}
            </Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setAsking(false)}>
              {t('web.settings.consents.keep')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="cpw-inline-buttons">
            {toAccept ? (
              <Button
                size="sm"
                variant="primary"
                loading={!!busy}
                disabled={policy.isFetching}
                onClick={() => void run(mine ? 'confirm' : 'agree')}
              >
                {t(mine ? 'web.settings.consents.confirm' : 'web.settings.consents.agree')}
              </Button>
            ) : null}
            {mine ? (
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setAsking(true)}>
                {t('web.settings.consents.withdraw')}
              </Button>
            ) : null}
          </div>
          {toAccept ? <p className="cpw-caption">{t('web.settings.consents.stepUp')}</p> : null}
        </>
      )}
    </section>
  );
}
