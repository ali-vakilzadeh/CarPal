'use client';
// Settings of the provider Web UI (PP12.T2, T3), three tabs kept in the address. Notifications are the signed-in
// person's own; Consents (?t=consents) and Plan (?t=plan) belong to the business: every member reads them, the owner
// changes them, and the server decides.
import type { OperationId } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { useActiveBusiness } from '@/features/shell';
import { useT } from '@/lib/i18n/client';
import { ConsentsTab } from './consents';
import { NotificationsTab } from './notifications';
import { PlanTab } from './plan';
import { SETTINGS_TABS, settingsTab, settingsTabHref, type SettingsTab } from './settings-model';

/** The reads of each tab, for Refresh. */
const READS: Record<SettingsTab, readonly OperationId[]> = {
  notifications: ['notification_prefs.get', 'me.get'],
  consents: ['org.consents_list', 'policy.current'],
  plan: ['subscription.org_get', 'plans.list'],
};

export function SettingsPage({ smsAvailable, vapidKey = null }: { smsAvailable: boolean; vapidKey?: string | null }) {
  const t = useT();
  const pathname = usePathname();
  const tab = settingsTab(useSearchParams().get('t'));
  const { orgId, role } = useActiveBusiness();
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const owner = role === 'provider_owner';

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all(READS[tab].map((op) => queryClient.invalidateQueries({ queryKey: [op] })));
    setRefreshing(false);
  };

  return (
    <div className="cpw-req-page cpw-set-page">
      <div className="cpw-req-head">
        <h1 className="cpw-page-title">{t('web.nav.settings')}</h1>
        <Button size="sm" variant="ghost" icon="refresh" loading={refreshing} onClick={() => void refresh()}>
          {t('provider.replies.refresh')}
        </Button>
      </div>
      <nav className="cpw-req-segments" aria-label={t('web.settings.tabsLabel')}>
        {SETTINGS_TABS.map((k) => (
          <Link
            key={k}
            href={settingsTabHref(pathname, k)}
            className="cpw-req-segment"
            aria-current={k === tab ? 'page' : undefined}
            data-segment={k}
            replace
          >
            {t(`web.settings.tabs.${k}`)}
          </Link>
        ))}
      </nav>
      {tab === 'notifications' ? (
        <NotificationsTab smsAvailable={smsAvailable} vapidKey={vapidKey} />
      ) : tab === 'consents' ? (
        <ConsentsTab key={orgId} orgId={orgId} owner={owner} />
      ) : (
        <PlanTab key={orgId} orgId={orgId} owner={owner} />
      )}
    </div>
  );
}
