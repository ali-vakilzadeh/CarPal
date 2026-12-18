// The service worker of the business web app (provider plan PP13.T1, T2). Hand-written, like the PWA's (pwa/src/sw/sw.ts),
// and smaller: business pages carry customer data and are private, no-store (PRV-GD-05), so nothing of a page, the BFF
// or the API is ever stored. tools/build-sw.mjs bundles this file into src/sw/generated/bundle.ts; the /sw.js route
// serves it behind a small config prefix.
//
//   install            takes control at once (nothing to prepare: the offline page is built in);
//   activate           removes caches of other names and claims the open pages;
//   fetch              hashed build files cache first; design-system files and icons from the cache while the
//                      network refreshes them; a page navigation from the network, or the built-in offline page when
//                      the network fails; everything else untouched;
//   push               shows the notification;
//   notificationclick  opens the page it belongs to (model.ts clickTarget) in a new window, so an open portal tab
//                      with a half-written reply is never reloaded.
import {
  MAX_STATIC,
  OFFLINE_HEADERS,
  STATIC_CACHE,
  classify,
  clickTarget,
  localeOfPath,
  offlineHtml,
  parsePush,
  type WorkerConfig,
} from './model';
import type { ExtendableEvent, FetchEvent, WorkerScope } from './worker-types';

declare const self: WorkerScope & { __CARPAL_WEB_SW__?: WorkerConfig };

const config: WorkerConfig = self.__CARPAL_WEB_SW__ ?? { version: 'dev', pwaUrl: 'https://pwa.carpals.ir' };

const storable = (res: Response) => res.ok && res.status === 200 && res.type === 'basic' && !res.redirected;

async function trim(): Promise<void> {
  const cache = await self.caches.open(STATIC_CACHE);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_STATIC)).map((k) => cache.delete(k)));
}

/** Fetches and, when the answer may be kept, stores a copy (in the background of the event). */
async function fetchAndStore(e: FetchEvent): Promise<Response> {
  const res = await self.fetch(e.request);
  if (storable(res)) {
    const copy = res.clone();
    e.waitUntil(
      self.caches
        .open(STATIC_CACHE)
        .then((c) => c.put(e.request, copy))
        .then(trim)
        .catch(() => undefined),
    );
  }
  return res;
}

async function cacheFirst(e: FetchEvent): Promise<Response> {
  const hit = await (await self.caches.open(STATIC_CACHE)).match(e.request);
  return hit ?? fetchAndStore(e);
}

/** The stored copy at once while the network refreshes it; the network when nothing is stored. */
async function staleWhileRevalidate(e: FetchEvent): Promise<Response> {
  const hit = await (await self.caches.open(STATIC_CACHE)).match(e.request);
  const fresh = fetchAndStore(e);
  if (!hit) return fresh;
  e.waitUntil(fresh.then(() => undefined).catch(() => undefined));
  return hit;
}

async function pageOrOffline(req: Request): Promise<Response> {
  try {
    return await self.fetch(req);
  } catch {
    const url = new URL(req.url);
    return new Response(offlineHtml(localeOfPath(url.pathname), `${url.pathname}${url.search}`), { status: 503, headers: OFFLINE_HEADERS });
  }
}

/** The page language of the open portal windows (the worker keeps no state), else Persian. */
async function currentLocale(): Promise<'fa' | 'en'> {
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
  const first = open.find((c) => c.url.startsWith(self.location.origin));
  return first ? localeOfPath(new URL(first.url).pathname) : 'fa';
}

self.addEventListener('install', (e: ExtendableEvent) => {
  e.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (e: ExtendableEvent) => {
  e.waitUntil(
    (async () => {
      const names = await self.caches.keys();
      await Promise.all(names.filter((n) => n !== STATIC_CACHE).map((n) => self.caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const strategy = classify({ url: new URL(req.url), origin: self.location.origin, method: req.method, mode: req.mode });
  if (strategy === 'static') e.respondWith(cacheFirst(e));
  else if (strategy === 'fresh') e.respondWith(staleWhileRevalidate(e));
  else if (strategy === 'page') e.respondWith(pageOrOffline(req));
});

self.addEventListener('push', (e) => {
  e.waitUntil(
    (async () => {
      const locale = await currentLocale();
      const p = parsePush(e.data ? e.data.text() : null, locale);
      const target = clickTarget(p, { pwaUrl: config.pwaUrl });
      await self.registration.showNotification(p.title, {
        body: p.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        lang: locale,
        dir: locale === 'fa' ? 'rtl' : 'ltr',
        ...(p.notificationId ? { tag: p.notificationId } : {}),
        data: { target },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data as { target?: string } | null)?.target ?? '/provider';
  // A new window, never a navigation of an open one: the open tab may hold a reply or a note the person is writing.
  e.waitUntil(self.clients.openWindow(new URL(target, self.location.origin).href).then(() => undefined));
});
