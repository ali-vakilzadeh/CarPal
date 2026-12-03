'use client';
// The full text in the sign-up "Read" dialogs (S-AUTH-03, P13.T7) and wherever a policy text in force is shown
// (PWA PB-01, backend S15b): the backend's text (policy.current) with its version and change summary. The body is
// Markdown without HTML, parsed by the legal page's own parser and rendered as React text, never as HTML. The terms and
// privacy dialogs also link the public page for reading in a new tab.
import type { PolicyKey } from '@carpal/api-contracts';
import { useMemo } from 'react';
import { SkeletonCard } from '@/components/shell/skeleton';
import { usePolicyText } from '@/lib/api/policies';
import { usePwaConfig } from '@/lib/config/client';
import { useLocale, useT } from '@/lib/i18n/client';
import { legalDocument } from './markdown';
import { LegalBody } from './legal-text';

export function PolicyTextBody({ policyKey }: { policyKey: PolicyKey }) {
  const t = useT();
  const locale = useLocale();
  const { supportEmail } = usePwaConfig();
  const q = usePolicyText(policyKey);
  const doc = useMemo(() => (q.data ? legalDocument(q.data.body.text) : null), [q.data]);
  if (q.isError) return <p className="pwa-text-body">{t('auth.signup.legalFailed')}</p>;
  if (!q.data || !doc) return <SkeletonCard lines={8} />;
  const page = policyKey === 'terms' || policyKey === 'privacy' ? `/${locale}/${policyKey}` : null;
  return (
    <div className="pwa-stack-sm">
      <p className="pwa-text-caption m-0">
        {t('auth.signup.legalVersion', { version: q.data.policy_version })}
        {page ? (
          <>
            {' '}
            <a className="pwa-link" href={page} target="_blank" rel="noopener">
              {t('auth.signup.legalOpen')}
            </a>
          </>
        ) : null}
      </p>
      {q.data.body.locale === 'en' && locale !== 'en' ? (
        <p className="pwa-legal-note pwa-text-caption m-0">{t('shell.legal.englishOnly')}</p>
      ) : null}
      {q.data.change_summary ? (
        <p className="pwa-text-body m-0" dir="auto">
          {q.data.change_summary.text}
        </p>
      ) : null}
      <LegalBody doc={doc} fill={{ supportEmail, domain: window.location.host }} headingOffset={1} lang={q.data.body.locale} />
    </div>
  );
}
