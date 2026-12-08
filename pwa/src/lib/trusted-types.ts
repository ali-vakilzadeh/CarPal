// The Trusted Types 'default' policy as a function, for src/instrumentation-client.ts. Same rules as
// TRUSTED_TYPES_BOOT_SCRIPT in src/lib/theme.ts (the inline copy for pages with the root layout); keep them equal.

type TrustedTypesLike = {
  defaultPolicy?: unknown;
  createPolicy?: (name: string, rules: { createScriptURL(u: string): string; createHTML(h: string): string }) => unknown;
};

/** Script URLs: same origin, under /_next/static/ only, returned unchanged. */
export function admitScriptUrl(url: string, origin: string): string {
  const x = new URL(url, origin);
  if (x.origin === new URL(origin).origin && x.pathname.startsWith('/_next/static/')) return url;
  throw new TypeError('script URL refused');
}

/** HTML: React's empty script element, or text that cannot create elements. */
export function admitHtml(html: string): string {
  if (html === '<script></script>' || !String(html).includes('<')) return html;
  throw new TypeError('HTML refused');
}

export function installTrustedTypesDefaultPolicy(
  win: { trustedTypes?: TrustedTypesLike; location: { href: string } } = window as never,
): void {
  try {
    const tt = win.trustedTypes;
    if (!tt?.createPolicy || tt.defaultPolicy) return;
    tt.createPolicy('default', {
      createScriptURL: (u) => admitScriptUrl(u, win.location.href),
      createHTML: (h) => admitHtml(h),
    });
  } catch {
    // A policy that cannot be created leaves the CSP as the guard.
  }
}
