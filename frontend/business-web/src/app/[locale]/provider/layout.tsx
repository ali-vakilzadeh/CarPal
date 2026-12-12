// The provider Web UI (provider plan PP2b.T2; Docs/90 §6.1): every page under /<locale>/provider gets the shell
// (navigation, top bar, banners) once the user is signed in and has a business. Client-side on purpose: the active
// business is chosen from ?org= and this browser's storage, which a server layout cannot see (PP2b decision).
// The shell renders its page only once the session is known, so the HTML is sent before a page's notFound() or
// redirect() could set the status: this layout decides those from the request path first (providerRouteOf).
// No <Suspense>: these routes render on demand, so useSearchParams needs none.
import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import '@carpal/business-ui/styles.css';
import { ProviderShell, providerRouteOf } from '@/features/shell';
import { requestPath } from '@/server/request-locale';

export default async function ProviderLayout({ children }: { children: ReactNode }) {
  const path = await requestPath();
  const route = path ? providerRouteOf(path) : ({ kind: 'page' } as const);
  if (route.kind === 'redirect') redirect(route.to);
  if (route.kind === 'missing') notFound();
  return <ProviderShell>{children}</ProviderShell>;
}
