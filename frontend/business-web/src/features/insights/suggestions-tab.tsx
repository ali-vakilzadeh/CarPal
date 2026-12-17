'use client';
// The AI suggestions tab (PP11.T4; P-INS-04): what AI proposes for the profile (ai.suggestions_list, pending), and
// the skills and cars it suggested (the set-up's Suggestions, decided with provider.gated_decide). Accepting a profile
// suggestion only records the answer: the backend changes nothing, so the text says so and "Edit it yourself" opens
// the setting. accept_with_edits is not offered for the same reason. "Ask for evidence" has no operation and is left out.
import type { AiSuggestion } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ds/badge';
import { Button, buttonClass } from '@/components/ds/button';
import { Suggestions } from '@/features/onboarding';
import { sectionPath } from '@/features/shell';
import { decideOutcome, type DecideOutcome } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { useLocale, useT } from '@/lib/i18n/client';
import { LIMIT, gapOf, gapTarget } from './insights-model';

type Answer = 'accept' | 'reject';

export function SuggestionsTab({ orgId }: { orgId: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<Answer | 'gone' | null>(null);
  const q = useApiQuery('ai.suggestions_list', {
    path: { org_id: orgId },
    query: { status: 'pending', target_type: 'organization', limit: LIMIT },
  });
  const items = q.data?.items.filter((s) => s.target.type === 'organization') ?? [];
  // Every run of the helper adds its suggestions again (PRV-BR-23): one row per setting, decided for all its copies.
  const groups = new Map<string, AiSuggestion[]>();
  for (const s of items) {
    const key = gapOf(s.proposed_payload) ?? s.id;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const reload = () => queryClient.invalidateQueries({ queryKey: ['ai.suggestions_list'] });
  const decided = async (what: Answer | 'gone') => {
    setNotice(what);
    await reload();
  };
  return (
    <>
      <p className="cpw-text">{t('web.insights.suggestions.intro')}</p>
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="ins-profile-suggestions">
        <h2 id="ins-profile-suggestions" className="cpw-onb-section-title">
          {t('web.insights.suggestions.profileTitle')}
        </h2>
        <p className="cpw-caption" role="status">
          {notice ? t(notice === 'gone' ? 'web.insights.decide.gone' : `web.insights.suggestions.decided.${notice}`) : null}
        </p>
        {!q.data ? (
          q.isPending ? (
            <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.insights.suggestions.profileTitle')} />
          ) : (
            <StateBlock
              kind="error"
              title={t('web.insights.suggestions.loadError')}
              action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
            />
          )
        ) : items.length === 0 && !q.data.next_cursor ? (
          <StateBlock kind="empty" title={t('web.insights.suggestions.empty')} />
        ) : (
          <>
            <p className="cpw-caption">{t('web.insights.suggestions.note')}</p>
            <ul className="cpw-req-list" data-testid="suggestion-list">
              {[...groups.values()].map((copies) => (
                <SuggestionRow key={copies[0]!.id} copies={copies} onDecided={decided} />
              ))}
            </ul>
            {q.data.next_cursor ? <p className="cpw-caption">{t('web.insights.suggestions.more')}</p> : null}
          </>
        )}
      </section>
      <Suggestions
        orgId={orgId}
        kind="capabilities"
        askedNotice="web.insights.suggestions.askDone"
        onAsked={reload}
        loadError="provider.today.loadError"
      />
      <Suggestions orgId={orgId} kind="coverage" canAsk={false} loadError="provider.today.loadError" />
    </>
  );
}

function SuggestionRow({ copies, onDecided }: { copies: AiSuggestion[]; onDecided: (what: Answer | 'gone') => Promise<void> }) {
  const t = useT();
  const locale = useLocale();
  const api = useApiClient();
  const s = copies[0]!;
  const [busy, setBusy] = useState<Answer | null>(null);
  const [error, setError] = useState<Exclude<DecideOutcome, 'gone'> | null>(null);
  const gap = gapOf(s.proposed_payload);
  const target = gap ? gapTarget(gap) : null;

  const decide = async (decision: Answer) => {
    setBusy(decision);
    setError(null);
    // 'gone' stands only when every copy was decided elsewhere; a failed copy stops here and can be tried again.
    let outcome: Answer | DecideOutcome = 'gone';
    for (const { id } of copies) {
      try {
        await api.api('ai.suggestion_decide', { path: { suggestion_id: id }, body: { decision } });
        outcome = decision;
      } catch (err) {
        const why = decideOutcome(err);
        if (why === 'gone') continue;
        outcome = why;
        break;
      }
    }
    if (outcome === 'readOnly' || outcome === 'failed') setError(outcome);
    else await onDecided(outcome);
    setBusy(null);
  };
  return (
    <li className="cpw-ins-row">
      <span className="cpw-badges">
        <span className="cpw-label">{t(`web.insights.suggestions.gap.${gap ?? 'other'}`)}</span>
        <Badge tone="accent" icon="spark">
          {t('web.insights.suggestions.ai')}
        </Badge>
      </span>
      <p className="cpw-text cpw-user-text" dir="auto">
        {s.suggestion_text}
      </p>
      {target ? null : <p className="cpw-caption">{t('web.insights.suggestions.noSetting')}</p>}
      <div className="cpw-inline-buttons">
        <Button size="sm" variant="primary" loading={busy === 'accept'} disabled={busy === 'reject'} onClick={() => void decide('accept')}>
          {t('web.insights.suggestions.accept')}
        </Button>
        {target ? (
          <Link
            href={`${sectionPath(locale, target.section)}${target.query ? `?${target.query}` : ''}`}
            className={buttonClass({ variant: 'secondary', size: 'sm' })}
          >
            {t('web.insights.suggestions.edit')}
          </Link>
        ) : null}
        <Button size="sm" variant="ghost" loading={busy === 'reject'} disabled={busy === 'accept'} onClick={() => void decide('reject')}>
          {t('web.insights.suggestions.reject')}
        </Button>
      </div>
      {error ? (
        <p className="cpw-error-text" role="alert">
          {t(`web.insights.decide.${error}`)}
        </p>
      ) : null}
    </li>
  );
}
