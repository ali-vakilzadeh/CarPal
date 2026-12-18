// Provider shell rules without React (provider plan PP2b.T2-T4): which memberships are provider businesses and which
// one is active (copied from pwa/src/features/provider/model.ts), the left navigation of Docs/90 §6.1 and the
// mockup's P-DASH-01, who may open each section (from the generated role table), and the banners.
// The server decides access (PRV-GD-03): the role here only hides what the server would refuse anyway, and a 403 on a
// page still shows the no-access state (S-SHARED-07).
import type { Membership, OrgStatus, Role, Subscription, VerificationStatus } from '@carpal/api-contracts';
import { RELATIVE_GROUP_TABLE, ROLE_TABLE } from '@/lib/api/generated/roles';
import type { OrgOperationId } from '@/lib/api/generated/operations';
import type { IconName } from '@/components/ds/icon';

export const PROVIDER_ROLES = ['provider_owner', 'provider_manager', 'provider_staff'] as const satisfies readonly Role[];
export type ProviderRole = (typeof PROVIDER_ROLES)[number];

const ROLE_RANK: Record<ProviderRole, number> = { provider_staff: 0, provider_manager: 1, provider_owner: 2 };

export const isProviderRole = (r: Role): r is ProviderRole => (PROVIDER_ROLES as readonly string[]).includes(r);

/** A provider business the signed-in user belongs to (PRV-GD-07 roles). */
export interface Business {
  orgId: string;
  name: string;
  role: ProviderRole;
  orgStatus: OrgStatus;
  verification: VerificationStatus;
}

/**
 * Provider businesses from me.memberships_list: active memberships with a provider role, one entry per organization
 * (the highest role), in the order the server lists them. Chosen by role, not by the organization type, so a hybrid
 * provider-vendor where the user is only vendor staff is not offered here.
 */
export function providerBusinesses(memberships: readonly Membership[]): Business[] {
  const out = new Map<string, Business>();
  for (const m of memberships) {
    if (m.status !== 'active' || !m.organization || !isProviderRole(m.role)) continue;
    const prev = out.get(m.organization.id);
    if (prev && ROLE_RANK[prev.role] >= ROLE_RANK[m.role]) continue;
    out.set(m.organization.id, {
      orgId: m.organization.id,
      name: m.organization.name,
      role: m.role,
      orgStatus: m.organization.status,
      verification: m.organization.verification_status,
    });
  }
  return [...out.values()];
}

/** The active business: the one asked for in the address, else the one kept on this device, else the first. */
export function pickBusiness(list: readonly Business[], requested: string | null, stored: string | null): Business | null {
  return list.find((b) => b.orgId === requested) ?? list.find((b) => b.orgId === stored) ?? list[0] ?? null;
}

// ---------------------------------------------------------------- navigation

/**
 * The sections of the left navigation in the mockup's order (P-DASH-01). `op` is the operation the section's page
 * cannot work without: a role that may not call it does not see the section and gets S-SHARED-07 on its address.
 * Settings and Help are for every member (PP12): each has their own notification choices and support requests and may
 * read the consents and the plan; the pages keep the owner's actions to the owner.
 * `soon` sections (Parts, Job log; PRV-GD-11) are greyed out and cannot be opened.
 */
export const NAV_SECTIONS = [
  { key: 'dashboard', icon: 'home', op: 'provider.appointments_list' },
  { key: 'requests', icon: 'list', op: 'provider.appointments_list' },
  { key: 'calendar', icon: 'calendar', op: 'provider.calendar' },
  { key: 'profile', icon: 'store', op: 'provider.profile_put' },
  { key: 'portfolio', icon: 'image', op: 'provider.portfolio_publish' },
  { key: 'reviews', icon: 'star', op: 'reviews.org_list' },
  { key: 'insights', icon: 'gauge', op: 'provider.insights_get' },
  { key: 'parts', icon: 'part', op: 'provider.insights_get', soon: true },
  { key: 'jobLog', icon: 'wrench', op: 'provider.job_log_delete', soon: true },
  { key: 'team', icon: 'user', op: 'org.members_list' },
  { key: 'settings', icon: 'sliders', op: 'subscription.org_get' },
  { key: 'help', icon: 'help', op: 'org.get' },
] as const satisfies readonly { key: string; icon: IconName; op: OrgOperationId; soon?: boolean }[];

export type SectionKey = (typeof NAV_SECTIONS)[number]['key'];
export type NavSection = (typeof NAV_SECTIONS)[number];

/** The address segment of a section (/<locale>/provider/<segment>). */
export const SECTION_SEGMENT: Record<SectionKey, string> = {
  dashboard: 'dashboard',
  requests: 'requests',
  calendar: 'calendar',
  profile: 'profile',
  portfolio: 'portfolio',
  reviews: 'reviews',
  insights: 'insights',
  parts: 'parts',
  jobLog: 'job-log',
  team: 'team',
  settings: 'settings',
  help: 'help',
};

/** The sections a page can be opened at (the soon sections have no page). */
export const OPEN_SECTIONS = NAV_SECTIONS.filter((s) => !('soon' in s)).map((s) => s.key);

export function sectionOfSegment(segment: string | undefined): NavSection | null {
  return NAV_SECTIONS.find((s) => SECTION_SEGMENT[s.key] === segment) ?? null;
}

export type ProviderRoute = { kind: 'page' } | { kind: 'missing' } | { kind: 'redirect'; to: string };

/**
 * What the provider layout does with a request path ("/<locale>/provider/..." plus its query), decided on the server
 * before the client shell renders. The shell does not render its page until the session is known, so a page's own
 * notFound() or redirect() would only reach a response that is already 200. /provider opens the dashboard (query
 * kept); a soon or unknown section is missing; start, the open sections and deeper paths are left to their pages.
 */
export function providerRouteOf(path: string): ProviderRoute {
  const q = path.indexOf('?');
  const pathname = q < 0 ? path : path.slice(0, q);
  const [, locale, area, segment, ...rest] = pathname.replace(/\/+$/, '').split('/');
  if (area !== 'provider' || !locale) return { kind: 'page' };
  if (segment === undefined) return { kind: 'redirect', to: `/${locale}/provider/dashboard${q < 0 ? '' : path.slice(q)}` };
  // The Workshop app's "Flag or request mediation" link opens reviews/<id>: the reviews page chooses it from ?r= (PP9).
  if (segment === 'reviews' && rest.length === 1 && rest[0]) {
    const query = new URLSearchParams(q < 0 ? '' : path.slice(q + 1));
    let id = rest[0];
    try {
      id = decodeURIComponent(id);
    } catch {
      // A broken escape stays as written: the page then says the review is not found.
    }
    // Another tab would hide the review.
    query.delete('t');
    query.delete('a');
    query.delete('d');
    query.set('r', id);
    return { kind: 'redirect', to: `/${locale}/provider/reviews?${query.toString()}` };
  }
  if (segment === 'start' || rest.length > 0) return { kind: 'page' };
  const s = sectionOfSegment(segment);
  return s && !('soon' in s) ? { kind: 'page' } : { kind: 'missing' };
}

/**
 * Who may call an organization operation in a provider business: the role table's fixed groups, or the groups whose
 * members depend on the organization's type (Docs/40 §0.5: in a provider business O+ is the owner, M+ the owner and
 * the manager, ANY every member).
 */
export function providerMay(role: ProviderRole, op: OrgOperationId): boolean {
  if ((ROLE_TABLE[role] as readonly string[]).includes(op)) return true;
  const inGroup = (g: keyof typeof RELATIVE_GROUP_TABLE) => (RELATIVE_GROUP_TABLE[g] as readonly string[]).includes(op);
  if (inGroup('ANY')) return true;
  if (inGroup('M+') && role !== 'provider_staff') return true;
  return inGroup('O+') && role === 'provider_owner';
}

export const canOpenSection = (role: ProviderRole, section: NavSection) => providerMay(role, section.op);

/** The navigation of a role: the sections it may open, the soon ones only where the role would later see them. */
export const navFor = (role: ProviderRole): NavSection[] => NAV_SECTIONS.filter((s) => canOpenSection(role, s));

export function sectionPath(locale: string, key: SectionKey): string {
  return `/${locale}/provider/${SECTION_SEGMENT[key]}`;
}

// ---------------------------------------------------------------- banners

/** The verification states that get a banner: not verified yet, waiting for CarPal, refused, or lapsed. */
export const BANNER_VERIFICATION = ['unverified', 'pending', 'rejected', 'expired'] as const satisfies readonly VerificationStatus[];
export type BannerVerification = (typeof BANNER_VERIFICATION)[number];

export type ShellBanner = { kind: 'verification'; status: BannerVerification } | { kind: 'trial'; daysLeft: number };

const DAY_MS = 86_400_000;

/** Whole days left of a running trial (rounded up, so its last day counts as 1), else null. */
export function trialDaysLeft(sub: Pick<Subscription, 'status' | 'trial_ends_at'> | null | undefined, now: number): number | null {
  if (!sub || sub.status !== 'trial' || !sub.trial_ends_at) return null;
  const end = Date.parse(sub.trial_ends_at);
  if (Number.isNaN(end) || end <= now) return null;
  return Math.ceil((end - now) / DAY_MS);
}

/** The banners above every page of the active business: verification first (it limits what the profile shows), then the trial. */
export function shellBanners(
  business: Business,
  sub: Pick<Subscription, 'status' | 'trial_ends_at'> | null | undefined,
  now: number,
): ShellBanner[] {
  const out: ShellBanner[] = [];
  const v = business.verification;
  if ((BANNER_VERIFICATION as readonly string[]).includes(v)) out.push({ kind: 'verification', status: v as BannerVerification });
  const days = trialDaysLeft(sub, now);
  if (days !== null) out.push({ kind: 'trial', daysLeft: days });
  return out;
}

// ---------------------------------------------------------------- language and theme links

/**
 * The same page in another language: the first segment of the address is the locale (PP2b.T1). The query stays, so
 * a filter or the open business survives the switch.
 */
export function localeSwitchHref(pathname: string, search: string, locale: string): string {
  const rest = pathname.replace(/^\/[^/]+/, '');
  const q = search && !search.startsWith('?') ? `?${search}` : search;
  return `/${locale}${rest}${q}`;
}

/** The current page with ?theme=…: the proxy stores the choice in a cookie and redirects back without it. */
export function themeHref(pathname: string, search: string, theme: string): string {
  const params = new URLSearchParams(search);
  params.set('theme', theme);
  return `${pathname}?${params.toString()}`;
}

// ---------------------------------------------------------------- opening a notification (PP13.T2)

/** The shell's address parameter of a notification a push click opens (src/sw/model.ts portalNotificationPath). */
export const OPEN_PARAM = 'open';

/**
 * The portal page of a business notification: an approval request opens the approvals tab (P+; staff, who cannot
 * answer it, see the review), a review its review, a dispute its dispute, an appointment its request. Null when the
 * portal has no page for it: the shell then opens the notifications panel.
 */
export function notificationPagePath(
  locale: string,
  role: ProviderRole,
  n: { template_key: string; reference: { type: string; id: string } | null },
): string | null {
  const ref = n.reference;
  if (!ref?.id) return null;
  const id = encodeURIComponent(ref.id);
  const plus = providerMay(role, 'review_approvals.list');
  if (ref.type === 'review') {
    const approval = n.template_key === 'review.approval_needed' || n.template_key === 'review.approval_reminder';
    return approval && plus ? `${sectionPath(locale, 'reviews')}?t=approvals&a=${id}` : `${sectionPath(locale, 'reviews')}?r=${id}`;
  }
  if (ref.type === 'dispute' && plus) return `${sectionPath(locale, 'reviews')}?t=disputes&d=${id}`;
  if (ref.type === 'appointment') return `${sectionPath(locale, 'requests')}?r=${id}`;
  return null;
}
