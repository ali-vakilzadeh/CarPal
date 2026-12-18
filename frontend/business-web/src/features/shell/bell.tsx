'use client';
// The notifications bell of the top bar (provider plan PP2b.T2): the unread count of the active business
// (notifications.unread_count with organization_id, read again every minute while the tab is visible) and a panel
// with its latest notifications. Texts come from the Workshop dictionary (provider.notifications, PRV-GD-08; the API
// sends template_key and plain template_params). Marking read goes by id: mark_read's up_to has no organization filter
// and would also mark the user's personal notifications (PRV-BR-13). The full list page arrives with PP3.
// openRequest: a push click the shell could not take to a page opens the panel (PP13.T2, opener.tsx).
import type { Notification } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ds/button';
import { cx } from '@/components/ds/cx';
import { IconButton } from '@/components/ds/icon-button';
import { useApiMutation, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey, Translate } from '@/lib/i18n/keys';
import type { Business } from './model';

const UNREAD_POLL_MS = 60_000;
const PANEL_LIMIT = 10;

type Formatter = ReturnType<typeof useFormat>;

/** A notification's title and text in the UI language; a generic line when this build does not know the template. */
export function renderBusinessNotification(n: Pick<Notification, 'template_key' | 'template_params'>, t: Translate, f: Formatter) {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.template_params ?? {}))
    vars[k] = typeof v === 'number' ? f.number(v) : String(v).replace(/_/g, ' ');
  const base = `provider.notifications.templates.${n.template_key}`;
  const title = t(`${base}.title` as MessageKey, vars);
  if (title === `${base}.title`)
    return { title: t('provider.notifications.generic.title'), text: t('provider.notifications.generic.text'), known: false };
  return { title, text: t(`${base}.text` as MessageKey, vars), known: true };
}

export function NotificationsBell({ business, openRequest = 0 }: { business: Business; openRequest?: number }) {
  const t = useT();
  const f = useFormat();
  const [open, setOpen] = useState(openRequest > 0);
  const [seenRequest, setSeenRequest] = useState(openRequest);
  if (openRequest !== seenRequest) {
    setSeenRequest(openRequest);
    setOpen(true);
  }
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  const unread = useApiQuery(
    'notifications.unread_count',
    { query: { organization_id: business.orgId } },
    { staleTime: 30_000, refetchInterval: UNREAD_POLL_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true },
  );
  const list = useApiQuery('notifications.list', { query: { organization_id: business.orgId, limit: PANEL_LIMIT } }, { enabled: open });
  const markRead = useApiMutation('notifications.mark_read', {
    onSuccess: () => void queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('notifications.') }),
  });

  // Close on Escape and on a click outside the bell.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const count = unread.data?.count ?? 0;
  const items = list.data?.items ?? [];
  const unreadIds = items.filter((n) => !n.read_at).map((n) => n.id);
  return (
    <div className="cpw-bell" ref={root}>
      <IconButton
        icon="bell"
        label={t('provider.notifications.bellLabel', { name: business.name })}
        count={count > 0 ? (count > 99 ? '99+' : f.number(count)) : undefined}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      />
      {open ? (
        <div id={panelId} className="cpw-bell-panel" role="region" aria-label={t('provider.notifications.title')}>
          <div className="cpw-bell-head">
            <h2 className="cpw-bell-title">{t('provider.notifications.title')}</h2>
            {unreadIds.length > 0 ? (
              <Button variant="ghost" size="sm" disabled={markRead.isPending} onClick={() => markRead.mutate({ body: { ids: unreadIds } })}>
                {t('provider.notifications.markAllRead')}
              </Button>
            ) : null}
          </div>
          {list.isPending ? (
            <p className="cpw-bell-note">{t('common.loading')}</p>
          ) : list.isError ? (
            <p className="cpw-bell-note" role="status">
              {t('states.error.title')}
            </p>
          ) : items.length === 0 ? (
            <p className="cpw-bell-note">{t('provider.notifications.empty')}</p>
          ) : (
            <ul className="cpw-bell-list">
              {items.map((n) => {
                const r = renderBusinessNotification(n, t, f);
                return (
                  <li key={n.id} className={cx('cpw-bell-item', !n.read_at && 'is-unread')}>
                    <button
                      type="button"
                      className="cpw-bell-row"
                      onClick={() => (n.read_at ? undefined : markRead.mutate({ body: { ids: [n.id] } }))}
                    >
                      <span className="cpw-bell-row-title">{r.title}</span>
                      <span className="cpw-bell-row-text">{r.text}</span>
                      <span className="cpw-bell-row-time">{f.date(n.created_at, 'dateTime')}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
