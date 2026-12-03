'use client';
// Re-consent after a policy text changes (PWA PB-02, backend S15b, Docs/40 §6.7, DQ-02 default), driven by
// Me.policy_reconsent (the same me.get read as Settings):
// - blocking (terms, privacy): a dialog with the text in force and Accept (policy.accept); it comes back until accepted;
// - notice (community guidelines): a one-time notice; "Got it" records it with policy.accept;
// - consent (a consent type's text): Confirm keeps the consents under the new text (policy.accept), Withdraw withdraws
//   them (consents.withdraw of consent_ids), Later hides it for this visit; a paused consent says so.
// policy.accept answers with the remaining list, which replaces the cached one. Fails open: when me.get cannot be read
// nothing is shown (the backend still refuses what needs the consent). Mounted in the signed-in shell only (never on
// /id/*, where the sign-in pages are).
import type { OperationResponse, PolicyReconsent } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { Dialog } from '@/components/shell/dialog';
import { policyOutdated, usePolicyText } from '@/lib/api/policies';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { PolicyTextBody } from './legal-dialog';

const idOf = (r: PolicyReconsent) => `${r.policy_key}@${r.policy_version}`;

export function ReconsentPrompt() {
  const me = useApiQuery('me.get', undefined, { staleTime: 60_000 });
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const items = me.data?.policy_reconsent ?? [];
  const current = items.find((r) => r.mode === 'blocking') ?? items.find((r) => !later.has(idOf(r)));
  if (!current) return null;
  return <ReconsentDialog key={idOf(current)} item={current} onLater={() => setLater((s) => new Set(s).add(idOf(current)))} />;
}

function ReconsentDialog({ item, onLater }: { item: PolicyReconsent; onLater: () => void }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const text = usePolicyText(item.policy_key);
  const [busy, setBusy] = useState<'accept' | 'withdraw' | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const name = text.data?.title.text ?? '';

  const run = async (kind: 'accept' | 'withdraw', action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      if (policyOutdated(api, err)) {
        setError('shell.reconsent.outdated');
        void queryClient.invalidateQueries({ queryKey: ['policy.current'] });
        void queryClient.invalidateQueries({ queryKey: apiQueryKey('me.get') });
      } else setError('shell.reconsent.failed');
    } finally {
      setBusy(null);
    }
  };

  const accept = () =>
    run('accept', async () => {
      const r = await api.api('policy.accept', { body: { policy_key: item.policy_key, policy_version: item.policy_version } });
      queryClient.setQueryData(apiQueryKey('me.get'), (old: OperationResponse<'me.get'> | undefined) =>
        old ? { ...old, policy_reconsent: r.policy_reconsent } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['consents.list'] });
    });

  const withdraw = () =>
    run('withdraw', async () => {
      for (const id of item.consent_ids) await api.api('consents.withdraw', { path: { consent_id: id } });
      await queryClient.invalidateQueries({ queryKey: apiQueryKey('me.get') });
      void queryClient.invalidateQueries({ queryKey: ['consents.list'] });
      void queryClient.invalidateQueries({ queryKey: apiQueryKey('me.preferences_get') });
    });

  const blocking = item.mode === 'blocking';
  const intro =
    item.mode === 'blocking'
      ? t('shell.reconsent.blockingText')
      : item.mode === 'notice'
        ? t('shell.reconsent.noticeText', { policy: name, date: f.date(item.effective_at) })
        : t('shell.reconsent.consentText', { policy: name });

  const footer = (
    <div className="pwa-inline-buttons">
      {item.mode === 'notice' ? (
        <Button variant="primary" size="sm" loading={busy === 'accept'} onClick={() => void accept()}>
          {t('shell.reconsent.dismiss')}
        </Button>
      ) : (
        <Button variant="primary" size="sm" loading={busy === 'accept'} onClick={() => void accept()}>
          {t(blocking ? 'shell.reconsent.accept' : 'shell.reconsent.confirm')}
        </Button>
      )}
      {item.mode === 'consent' && item.consent_ids.length ? (
        <Button variant="secondary" size="sm" loading={busy === 'withdraw'} onClick={() => void withdraw()}>
          {t('shell.reconsent.withdraw')}
        </Button>
      ) : null}
      {item.mode === 'consent' ? (
        <Button variant="ghost" size="sm" onClick={onLater}>
          {t('shell.reconsent.later')}
        </Button>
      ) : null}
    </div>
  );

  return (
    <Dialog
      name="reconsent"
      open
      // A blocking text stays until accepted; the others can be put off for this visit.
      onClose={blocking ? () => undefined : onLater}
      title={t('shell.reconsent.title')}
      footer={footer}
      scrollableBody
    >
      <div className="pwa-stack-sm" data-testid="reconsent">
        <p className="pwa-text-body m-0">{intro}</p>
        {item.mode === 'consent' && item.paused ? <p className="pwa-text-caption m-0">{t('shell.reconsent.pausedNote')}</p> : null}
        {error ? (
          <p className="pwa-text-body m-0" role="alert">
            {t(error)}
          </p>
        ) : null}
        <PolicyTextBody policyKey={item.policy_key} />
      </div>
    </Dialog>
  );
}
