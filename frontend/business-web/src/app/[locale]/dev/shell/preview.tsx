'use client';
// The shell with fixed businesses and a fake transport (dev only; see page.tsx).
import { useState } from 'react';
import { ShellGate, SectionGate, StaticProviderContext, sectionOfSegment, type ProviderRole } from '@/features/shell';
import { fixtureBusinesses, fixtureContext, fixtureTransport } from '@/features/shell/fixtures';
import { createApiClient } from '@/lib/api/client';
import { ApiProvider } from '@/lib/api/query';
import { useT } from '@/lib/i18n/client';

export function ShellPreview({ role, none, section }: { role: ProviderRole; none: boolean; section: string }) {
  const t = useT();
  const [client] = useState(() => createApiClient({ transport: fixtureTransport() }));
  const [businesses, setBusinesses] = useState(() => (none ? [] : fixtureBusinesses(role)));
  const s = sectionOfSegment(section) ?? sectionOfSegment('dashboard')!;
  const select = (orgId: string) => setBusinesses((list) => [...list.filter((b) => b.orgId === orgId), ...list.filter((b) => b.orgId !== orgId)]);
  return (
    <ApiProvider client={client}>
      <StaticProviderContext value={fixtureContext(businesses, select)}>
        <ShellGate>
          <SectionGate section={s.key}>
            <section className="cpw-page">
              <h1 className="cpw-page-title">{t(`web.nav.${s.key}`)}</h1>
              <p className="cpw-page-text">{t('web.section.later')}</p>
            </section>
          </SectionGate>
        </ShellGate>
      </StaticProviderContext>
    </ApiProvider>
  );
}
