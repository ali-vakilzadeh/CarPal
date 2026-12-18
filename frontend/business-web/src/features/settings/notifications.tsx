'use client';
// Settings › Notifications (PP12.T2): the same matrix as the PWA (pwa/src/features/settings/notifications-section.tsx),
// because the choices belong to the person and count in every CarPal app. Browser push, quiet hours and "only safety
// alerts" stay in the PWA. notification_prefs.put replaces the whole list, so changes are sent one after the other,
// each with the newest list: a slower, older save can never undo a later choice.
import type { NotificationPreference } from '@carpal/api-contracts';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { ReadState } from './parts';
import {
  findPreference,
  FREQUENCIES,
  MATRIX_CATEGORIES,
  MATRIX_CHANNELS,
  SMS_CATEGORIES,
  withPreference,
  type PreferenceChange,
} from './settings-model';

const PREFS_KEY = apiQueryKey('notification_prefs.get');
type Prefs = { items: NotificationPreference[] };

/**
 * The save queue of one query client (so of the page, not of the tab): leaving the tab and coming back while a save
 * is open must not start a second, parallel save that could land last with an older list.
 */
interface SaveQueue {
  waiting: Prefs | null;
  running: boolean;
  // While saves are open this is the list the person chose; a read that lands meanwhile may still hold the server's
  // older list, so the next change builds on this, never on the cache.
  chosen: Prefs | null;
  view: { saving: boolean; error: MessageKey | null };
  listeners: Set<() => void>;
}
const queues = new WeakMap<QueryClient, SaveQueue>();

function queueOf(queryClient: QueryClient): SaveQueue {
  let q = queues.get(queryClient);
  if (!q) {
    q = { waiting: null, running: false, chosen: null, view: { saving: false, error: null }, listeners: new Set() };
    queues.set(queryClient, q);
  }
  return q;
}

function setView(q: SaveQueue, view: Partial<SaveQueue['view']>) {
  q.view = { ...q.view, ...view };
  for (const l of q.listeners) l();
}

/** Applies one change and, unless a save is already running, sends the newest list until nothing waits. */
async function saveChange(q: SaveQueue, queryClient: QueryClient, api: ApiClient, c: PreferenceChange) {
  const shown = (q.running && q.chosen) || queryClient.getQueryData<Prefs>(PREFS_KEY);
  if (!shown) return;
  void queryClient.cancelQueries({ queryKey: PREFS_KEY });
  const next = { items: withPreference(shown.items, c) };
  queryClient.setQueryData(PREFS_KEY, next);
  q.chosen = next;
  q.waiting = next;
  setView(q, { error: null });
  if (q.running) return;
  q.running = true;
  setView(q, { saving: true });
  let saved = shown;
  while (q.waiting) {
    const body: Prefs = q.waiting;
    q.waiting = null;
    try {
      saved = await api.api('notification_prefs.put', { body });
      void queryClient.cancelQueries({ queryKey: PREFS_KEY });
      queryClient.setQueryData(PREFS_KEY, q.waiting ?? saved);
    } catch (err) {
      // A choice made meanwhile was built on the refused one: both go back to what is saved.
      q.waiting = null;
      q.chosen = saved;
      queryClient.setQueryData(PREFS_KEY, saved);
      setView(q, {
        error:
          err instanceof ApiProblem && err.code === 'CONSENT_REQUIRED'
            ? 'web.settings.notifications.marketing'
            : 'web.settings.notifications.notSaved',
      });
    }
  }
  q.running = false;
  q.chosen = null;
  setView(q, { saving: false });
}

function useSavePreference() {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const q = queueOf(queryClient);
  const subscribe = useCallback(
    (l: () => void) => {
      q.listeners.add(l);
      return () => void q.listeners.delete(l);
    },
    [q],
  );
  const view = useSyncExternalStore(
    subscribe,
    () => q.view,
    () => q.view,
  );
  const change = (c: PreferenceChange) => saveChange(q, queryClient, api, c);
  return { change, saving: view.saving, error: view.error };
}

export function NotificationsTab({ smsAvailable }: { smsAvailable: boolean }) {
  const t = useT();
  const prefs = useApiQuery('notification_prefs.get', undefined, { staleTime: 60_000 });
  const me = useApiQuery('me.get', undefined, { staleTime: 60_000 });
  const { change, saving, error } = useSavePreference();
  const smsReady = smsAvailable && !!me.data?.phone_verified_at;
  const items = prefs.data?.items;
  const cell = (category: string, channel: (typeof MATRIX_CHANNELS)[number] | 'sms') =>
    t('web.settings.notifications.cell', { category, channel: t(`web.settings.notifications.ch.${channel}`) });
  const safety = t('web.settings.notifications.safetyRow');

  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-set-notify">
      <h2 id="cpw-set-notify" className="cpw-onb-section-title">
        {t('web.settings.notifications.matrixTitle')}
      </h2>
      <p className="cpw-text">{t('web.settings.notifications.intro')}</p>
      {items ? (
        <div className="cpw-set-tablewrap">
          <table className="cpw-set-table" aria-labelledby="cpw-set-notify" aria-busy={saving}>
            <thead>
              <tr>
                <th scope="col">{t('web.settings.notifications.colCategory')}</th>
                {[...MATRIX_CHANNELS, 'sms' as const].map((ch) => (
                  <th scope="col" key={ch}>
                    {t(`web.settings.notifications.ch.${ch}`)}
                  </th>
                ))}
                <th scope="col">{t('web.settings.notifications.colFrequency')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">
                  {safety}
                  <span className="cpw-caption cpw-set-sub">{t('web.settings.notifications.safetyHint')}</span>
                </th>
                {MATRIX_CHANNELS.map((ch) => (
                  <td key={ch}>
                    <input type="checkbox" checked disabled aria-label={cell(safety, ch)} />
                  </td>
                ))}
                <td>
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">{t('web.settings.notifications.noSms')}</span>
                </td>
                <td>{t('web.settings.notifications.freq.immediate')}</td>
              </tr>
              {MATRIX_CATEGORIES.map((category) => {
                const name = t(`web.settings.notifications.cat.${category}`);
                const email = findPreference(items, 'email', category);
                return (
                  <tr key={category} data-testid={`prefs-${category}`}>
                    <th scope="row">{name}</th>
                    {MATRIX_CHANNELS.map((channel) => (
                      <td key={channel}>
                        <input
                          type="checkbox"
                          checked={findPreference(items, channel, category)?.enabled ?? false}
                          aria-label={cell(name, channel)}
                          onChange={(e) => void change({ channel, category, enabled: e.target.checked })}
                        />
                      </td>
                    ))}
                    <td>
                      {SMS_CATEGORIES.includes(category) ? (
                        <input
                          type="checkbox"
                          checked={findPreference(items, 'sms', category)?.enabled ?? false}
                          disabled={!smsReady}
                          aria-label={cell(name, 'sms')}
                          onChange={(e) => void change({ channel: 'sms', category, enabled: e.target.checked })}
                        />
                      ) : (
                        <>
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">{t('web.settings.notifications.noSms')}</span>
                        </>
                      )}
                    </td>
                    <td>
                      <select
                        className="cpw-set-select"
                        value={email?.frequency ?? 'immediate'}
                        disabled={!email?.enabled}
                        aria-label={t('web.settings.notifications.freqLabel', { category: name })}
                        onChange={(e) =>
                          void change({ channel: 'email', category, frequency: e.target.value as NotificationPreference['frequency'] })
                        }
                      >
                        {FREQUENCIES.map((f) => (
                          <option key={f} value={f}>
                            {t(`web.settings.notifications.freq.${f}`)}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <ReadState
          failed={prefs.isError}
          title={t('web.settings.notifications.matrixTitle')}
          errorText={t('web.settings.notifications.failed')}
          retry={prefs.refetch}
        />
      )}
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {items && (me.data || !smsAvailable) ? (
        <p className="cpw-caption">
          {t(
            !smsAvailable
              ? 'web.settings.notifications.smsUnavailable'
              : smsReady
                ? 'web.settings.notifications.channelsNote'
                : 'web.settings.notifications.smsNeedsPhone',
          )}
        </p>
      ) : null}
    </section>
  );
}
