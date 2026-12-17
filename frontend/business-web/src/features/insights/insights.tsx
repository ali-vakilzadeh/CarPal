'use client';
// Insights of the provider Web UI (PP11; P-INS-01..04, for P+): four tabs kept in the address. Overview (the skill
// heatmap and the map and search figures), Skills (?t=skills&c=<id>, a master-detail with the evidence of a skill),
// Improvement plan (?t=plan) and AI suggestions (?t=suggestions). Every number comes from the server; only the
// suggestion texts are written by AI, and they say so. The server decides access (consent, plan, trial): a refused
// read or decision is explained where it happens.
import type { OperationId } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { useActiveBusiness } from '@/features/shell';
import { useT } from '@/lib/i18n/client';
import { INSIGHTS_TABS, insightsTab, type InsightsTab } from './insights-model';
import { OverviewTab } from './overview';
import { PlanTab } from './plan';
import { SkillsTab } from './skills';
import { SuggestionsTab } from './suggestions-tab';

/** The reads of each tab, for Refresh. */
const READS: Record<InsightsTab, readonly OperationId[]> = {
  overview: ['ai.skill_heatmap', 'provider.insights_get'],
  skills: ['provider.capabilities_list', 'provider.capability_evidence_list', 'badges.list', 'provider.insights_get'],
  plan: ['provider.profile_get', 'reviews.org_list'],
  suggestions: ['ai.suggestions_list', 'provider.capabilities_list', 'provider.coverage_list'],
};

export function InsightsPage() {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams();
  const { orgId } = useActiveBusiness();
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const tab = insightsTab(search.get('t'));

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all(READS[tab].map((op) => queryClient.invalidateQueries({ queryKey: [op] })));
    setRefreshing(false);
  };
  const tabHref = (k: InsightsTab) => (k === 'overview' ? pathname : `${pathname}?t=${k}`);

  return (
    <div className="cpw-req-page cpw-ins-page">
      <div className="cpw-req-head">
        <h1 className="cpw-page-title">{t('web.nav.insights')}</h1>
        <Button size="sm" variant="ghost" icon="refresh" loading={refreshing} onClick={() => void refresh()}>
          {t('provider.replies.refresh')}
        </Button>
      </div>
      <nav className="cpw-req-segments" aria-label={t('web.insights.tabsLabel')}>
        {INSIGHTS_TABS.map((k) => (
          <Link
            key={k}
            href={tabHref(k)}
            className="cpw-req-segment"
            aria-current={k === tab ? 'page' : undefined}
            data-segment={k}
            replace
          >
            {t(`web.insights.tabs.${k}`)}
          </Link>
        ))}
      </nav>
      {tab === 'overview' ? (
        <OverviewTab key={orgId} orgId={orgId} />
      ) : tab === 'skills' ? (
        <SkillsTab key={orgId} orgId={orgId} chosen={search.get('c')} listHref={tabHref('skills')} planHref={tabHref('plan')} />
      ) : tab === 'plan' ? (
        <PlanTab key={orgId} orgId={orgId} />
      ) : (
        <SuggestionsTab key={orgId} orgId={orgId} />
      )}
    </div>
  );
}
