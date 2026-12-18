// What the business web app's service worker decides (provider plan PP13.T1, T2). Pure, no worker globals: the worker
// (sw.ts) and the unit tests in node both use it. Adapted from pwa/src/sw/ (routes.ts, push.ts), with one rule that
// differs: business pages carry customer data and are private, no-store (PRV-GD-05), so this worker keeps the app
// shell only, hashed build files, the design-system files and the icons, and never a page, a BFF answer or an API answer.

/** Settings the /sw.js route puts in front of the worker bundle (self.__CARPAL_WEB_SW__). */
export interface WorkerConfig {
  /** Changes with every build of the worker or the app; a new value is a new worker. */
  version: string;
  /** The consumer PWA (pwa.<DOMAIN>, no trailing slash): personal notifications open its list. */
  pwaUrl: string;
}

export const STATIC_CACHE = 'cpw-static';
export const MAX_STATIC = 300;

export type Strategy = 'static' | 'fresh' | 'page' | 'pass';

/**
 * How the worker answers a request: `static` cache first (hashed build files never change under one URL), `fresh`
 * from the cache while the network refreshes it (design-system files and icons keep their URL across deploys),
 * `page` from the network with the built-in offline page when it fails, `pass` not at all (the browser's own fetch).
 */
export function classify(o: { url: URL; origin: string; method: string; mode: string }): Strategy {
  if (o.method !== 'GET' || o.url.origin !== o.origin) return 'pass';
  const path = o.url.pathname;
  if (/^\/(?:bff|api|id)(?:\/|$)/.test(path)) return 'pass';
  if (o.mode === 'navigate') return 'page';
  if (path.startsWith('/_next/static/')) return 'static';
  if (path.startsWith('/ds/') || path.startsWith('/icons/')) return 'fresh';
  return 'pass';
}

const OFFLINE: Record<'fa' | 'en', { title: string; text: string; retry: string }> = {
  en: {
    title: 'You are offline',
    text: 'CarPal Business needs a connection. Nothing is saved on this computer, so pages open again once you are back online.',
    retry: 'Try again',
  },
  fa: {
    title: 'اتصال اینترنت برقرار نیست',
    text: 'کارپال کسب‌وکار به اینترنت نیاز دارد. چیزی روی این کامپیوتر ذخیره نمی‌شود؛ وقتی دوباره وصل شدید، صفحه‌ها باز می‌شوند.',
    retry: 'دوباره امتحان کنید',
  },
};

/** The locale of a page path (/fa/…, /en/…), else Persian, the default market's language. */
export function localeOfPath(path: string): 'fa' | 'en' {
  return /^\/en(?:[/?#]|$)/.test(path) ? 'en' : 'fa';
}

/** The page the worker answers a navigation with when the network fails: plain text, no script, no stored data. */
export function offlineHtml(locale: 'fa' | 'en', href: string): string {
  const t = OFFLINE[locale];
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html lang="${locale}" dir="${locale === 'fa' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(t.title)}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#fff;color:#0c1136}main{max-width:28rem;padding:1.5rem;text-align:center}h1{font-size:1.25rem}a{display:inline-block;margin-top:1rem;padding:.6rem 1.2rem;border-radius:.5rem;background:#0c1136;color:#fff;text-decoration:none}</style></head><body><main><h1>${esc(t.title)}</h1><p>${esc(t.text)}</p><a href="${esc(href)}">${esc(t.retry)}</a></main></body></html>`;
}

/** Headers of the offline page: no caching, and a policy that allows its own style only. */
export const OFFLINE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
} as const;

// ---------------------------------------------------------------- push

export interface PushPayload {
  title: string;
  body: string;
  notificationId: string | null;
  templateKey: string | null;
  organizationContextId: string | null;
}

const FALLBACK = {
  en: { title: 'CarPal Business', body: 'You have a new notification.' },
  fa: { title: 'کارپال کسب‌وکار', body: 'یک اعلان تازه دارید.' },
} as const;

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/**
 * Reads a push message (JSON, or plain text as the body). The backend's sender sends { title, body, data: {
 * notification_id, template_key } } in the recipient's language; organization_context_id is read where PRV-BR-09
 * will put it, in data or at the top.
 */
export function parsePush(text: string | null, locale: 'fa' | 'en'): PushPayload {
  let raw: unknown = null;
  if (text) {
    try {
      raw = JSON.parse(text);
    } catch {
      raw = { body: text };
    }
  }
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const data = o.data && typeof o.data === 'object' ? (o.data as Record<string, unknown>) : {};
  return {
    title: str(o.title, 120) ?? FALLBACK[locale].title,
    body: str(o.body, 500) ?? FALLBACK[locale].body,
    notificationId: str(data.notification_id, 64),
    templateKey: str(data.template_key, 120),
    organizationContextId: str(data.organization_context_id ?? o.organization_context_id, 64),
  };
}

/**
 * Templates only a provider business receives (backend modules/notification/domain/routing.ts; the same list as
 * pwa/src/sw/workshop-links.ts), so a push of one is a business push even without an organization context.
 */
const PROVIDER_ONLY = new Set(['appointment.request_received', 'appointment.delay', 'review.approval_needed', 'review.approval_reminder']);

/** The portal page that opens one notification of a business (the shell's opener, features/shell/opener.ts). */
export function portalNotificationPath(notificationId: string | null, orgId: string | null): string {
  const q = new URLSearchParams();
  if (notificationId) q.set('open', notificationId);
  if (orgId) q.set('org', orgId);
  const qs = q.toString();
  // No locale: the proxy adds the person's language (cookie, then Accept-Language) and keeps the query. Straight to
  // the dashboard: one redirect less between the click and the page, and none that could drop the query.
  return `/provider/dashboard${qs ? `?${qs}` : ''}`;
}

/**
 * Where a click goes. One web push token per browser and user gets every push of the account (PRV-BR-09b), so the
 * portal's worker also receives personal ones: a business push (an organization context, or a provider-only template)
 * opens the portal, anything else the consumer PWA's notifications list, which hands a business row on to CarPal
 * Workshop for provider members (PW8).
 */
export function clickTarget(
  p: Pick<PushPayload, 'notificationId' | 'templateKey' | 'organizationContextId'>,
  o: { pwaUrl: string },
): string {
  if (p.organizationContextId || PROVIDER_ONLY.has(p.templateKey ?? ''))
    return portalNotificationPath(p.notificationId, p.organizationContextId);
  const open = p.notificationId ? `?open=${encodeURIComponent(p.notificationId)}` : '';
  return `${o.pwaUrl}/notifications${open}`;
}
