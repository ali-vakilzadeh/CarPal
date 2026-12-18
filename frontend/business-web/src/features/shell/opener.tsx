'use client';
// Opening a notification from a push click (provider plan PP13.T2). The service worker opens
// /provider/dashboard?open=<notification id>&org=<business> (src/sw/model.ts); once the context has made that business active
// and dropped ?org=, the shell finds the notification among the business's latest 50, marks it read and moves to its
// page (model.ts notificationPagePath). A notification the portal has no page for, or one it cannot find (older, of
// another business, or a push without a business: PRV-BR-09), opens the notifications panel instead.
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useApiClient } from '@/lib/api/query';
import { useLocale } from '@/lib/i18n/client';
import { OPEN_PARAM, notificationPagePath, type Business } from './model';

const LOOKUP_LIMIT = 50;

export function NotificationOpener({ business, onNotFound }: { business: Business; onNotFound: () => void }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const id = params.get(OPEN_PARAM);
  // The context takes ?org= out of the address first; acting before would fight over the address.
  const waiting = params.has('org');
  const handled = useRef<string | null>(null);
  const latest = useRef({ params, pathname, onNotFound });
  useEffect(() => {
    latest.current = { params, pathname, onNotFound };
  });

  useEffect(() => {
    if (!id || waiting || handled.current === id) return;
    handled.current = id;
    void (async () => {
      let target: string | null = null;
      try {
        const list = await api.api('notifications.list', { query: { organization_id: business.orgId, limit: LOOKUP_LIMIT } });
        const n = list.items.find((x) => x.id === id);
        if (n) {
          target = notificationPagePath(locale, business.role, n);
          if (!n.read_at) {
            await api.api('notifications.mark_read', { body: { ids: [n.id] } }).catch(() => undefined);
            void queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('notifications.') });
          }
        }
      } catch {
        // the panel shows its own state
      }
      if (target) {
        router.replace(target);
        return;
      }
      const { params: now, pathname: path, onNotFound: notFound } = latest.current;
      const rest = new URLSearchParams(now.toString());
      rest.delete(OPEN_PARAM);
      const qs = rest.toString();
      router.replace(`${path}${qs ? `?${qs}` : ''}`, { scroll: false });
      notFound();
    })();
  }, [id, waiting, api, business.orgId, business.role, locale, queryClient, router]);

  return null;
}
