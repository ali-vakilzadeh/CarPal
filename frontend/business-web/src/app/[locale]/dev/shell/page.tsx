// Dev-only preview of the provider shell with made-up data (PP2b; the "by eye" check in FA and EN in the three
// themes before PP1b's sign-in exists). No session and no API calls: the shell reads fixed businesses and a fake
// transport. Refused (404) in every build that is not `next dev`, like the PWA's CARPAL_PWA_DEMO pages.
//   /<locale>/dev/shell?role=owner|manager|staff     the shell at that role (S-SHARED-07 on ?section=profile for staff)
//   /<locale>/dev/shell?none=1                       the no-business state
import { notFound } from 'next/navigation';
import '@carpal/business-ui/styles.css';
import { ShellPreview } from './preview';

type Search = Promise<Record<string, string | string[] | undefined>>;

export const metadata = { robots: { index: false, follow: false } };

export default async function DevShellPage({ searchParams }: { searchParams: Search }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const role = one(q.role);
  return (
    <ShellPreview
      role={role === 'staff' ? 'provider_staff' : role === 'manager' ? 'provider_manager' : 'provider_owner'}
      none={one(q.none) === '1'}
      section={one(q.section) ?? 'dashboard'}
    />
  );
}
