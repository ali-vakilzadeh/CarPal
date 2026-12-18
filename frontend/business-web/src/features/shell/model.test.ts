import type { Membership } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  NAV_SECTIONS,
  canOpenSection,
  localeSwitchHref,
  navFor,
  notificationPagePath,
  pickBusiness,
  providerBusinesses,
  providerRouteOf,
  sectionOfSegment,
  shellBanners,
  themeHref,
  trialDaysLeft,
  type Business,
} from './model';

const section = (key: string) => NAV_SECTIONS.find((s) => s.key === key)!;
const keys = (role: Business['role']) => navFor(role).map((s) => s.key);

const membership = (orgId: string, role: string, status = 'active', name = orgId) =>
  ({ status, role, organization: { id: orgId, name, status: 'active', verification_status: 'verified' } }) as unknown as Membership;

describe('provider shell model (PP2b)', () => {
  it('provider_staff cannot open a P+ page (acceptance)', () => {
    for (const k of ['profile', 'portfolio', 'insights', 'team']) expect(canOpenSection('provider_staff', section(k))).toBe(false);
    expect(keys('provider_staff')).toEqual(['dashboard', 'requests', 'calendar', 'reviews', 'settings', 'help']);
  });

  it('owner and manager navigation follows the mockup, Parts and Job log included as soon entries', () => {
    const all = [
      'dashboard',
      'requests',
      'calendar',
      'profile',
      'portfolio',
      'reviews',
      'insights',
      'parts',
      'jobLog',
      'team',
      'settings',
      'help',
    ];
    expect(keys('provider_owner')).toEqual(all);
    expect(keys('provider_manager')).toEqual(all);
    expect(
      navFor('provider_owner')
        .filter((s) => 'soon' in s)
        .map((s) => s.key),
    ).toEqual(['parts', 'jobLog']);
  });

  it('maps address segments to sections', () => {
    expect(sectionOfSegment('job-log')?.key).toBe('jobLog');
    expect(sectionOfSegment('dashboard')?.key).toBe('dashboard');
    expect(sectionOfSegment('admin')).toBeNull();
    expect(sectionOfSegment(undefined)).toBeNull();
  });

  it('decides /provider redirects and missing sections on the server, before the client shell', () => {
    expect(providerRouteOf('/fa/provider')).toEqual({ kind: 'redirect', to: '/fa/provider/dashboard' });
    expect(providerRouteOf('/en/provider/?org=x')).toEqual({ kind: 'redirect', to: '/en/provider/dashboard?org=x' });
    expect(providerRouteOf('/en/provider/parts')).toEqual({ kind: 'missing' });
    expect(providerRouteOf('/en/provider/job-log?org=x')).toEqual({ kind: 'missing' });
    expect(providerRouteOf('/en/provider/nope')).toEqual({ kind: 'missing' });
    expect(providerRouteOf('/fa/provider/dashboard?org=x')).toEqual({ kind: 'page' });
    expect(providerRouteOf('/fa/provider/team')).toEqual({ kind: 'page' });
    expect(providerRouteOf('/fa/provider/help?ticket=x')).toEqual({ kind: 'page' });
    expect(providerRouteOf('/fa/provider/start')).toEqual({ kind: 'page' });
    expect(providerRouteOf('/fa/provider/requests/123')).toEqual({ kind: 'page' });
  });

  it('sends a review deep link to the reviews page with the review chosen, keeping the business', () => {
    expect(providerRouteOf('/en/provider/reviews/rv-1?org=o-1')).toEqual({ kind: 'redirect', to: '/en/provider/reviews?org=o-1&r=rv-1' });
    expect(providerRouteOf('/en/provider/reviews/rv-1?t=approvals&a=x&d=y')).toEqual({
      kind: 'redirect',
      to: '/en/provider/reviews?r=rv-1',
    });
    expect(providerRouteOf('/fa/provider/reviews/rv%202')).toEqual({ kind: 'redirect', to: '/fa/provider/reviews?r=rv+2' });
    expect(providerRouteOf('/fa/provider/reviews')).toEqual({ kind: 'page' });
    expect(providerRouteOf('/fa/provider/reviews/a/b')).toEqual({ kind: 'page' });
  });

  it('lists provider businesses once each, at the highest role, active memberships only', () => {
    const list = providerBusinesses([
      membership('a', 'provider_staff'),
      membership('a', 'provider_manager'),
      membership('b', 'provider_owner', 'invited'),
      membership('c', 'vendor_owner'),
      membership('d', 'provider_owner'),
    ]);
    expect(list.map((b) => [b.orgId, b.role])).toEqual([
      ['a', 'provider_manager'],
      ['d', 'provider_owner'],
    ]);
  });

  it('picks the requested business, else the stored one, else the first', () => {
    const list = providerBusinesses([membership('a', 'provider_owner'), membership('b', 'provider_staff')]);
    expect(pickBusiness(list, 'b', 'a')?.orgId).toBe('b');
    expect(pickBusiness(list, 'gone', 'b')?.orgId).toBe('b');
    expect(pickBusiness(list, null, null)?.orgId).toBe('a');
    expect(pickBusiness([], 'a', 'a')).toBeNull();
  });

  it('counts trial days rounded up, only while a trial runs', () => {
    const now = Date.parse('2026-12-12T10:00:00Z');
    expect(trialDaysLeft({ status: 'trial', trial_ends_at: '2026-12-13T09:00:00Z' }, now)).toBe(1);
    expect(trialDaysLeft({ status: 'trial', trial_ends_at: '2027-01-22T10:00:00Z' }, now)).toBe(41);
    expect(trialDaysLeft({ status: 'trial', trial_ends_at: '2026-12-01T00:00:00Z' }, now)).toBeNull();
    expect(trialDaysLeft({ status: 'active', trial_ends_at: '2027-01-22T10:00:00Z' }, now)).toBeNull();
    expect(trialDaysLeft(undefined, now)).toBeNull();
  });

  it('shows the verification banner first, then the trial; none for a verified business without a trial', () => {
    const now = Date.parse('2026-12-12T10:00:00Z');
    const b = (verification: Business['verification']): Business => ({
      orgId: 'a',
      name: 'A',
      role: 'provider_owner',
      orgStatus: 'active',
      verification,
    });
    expect(shellBanners(b('pending'), { status: 'trial', trial_ends_at: '2026-12-20T10:00:00Z' }, now)).toEqual([
      { kind: 'verification', status: 'pending' },
      { kind: 'trial', daysLeft: 8 },
    ]);
    expect(shellBanners(b('verified'), { status: 'active', trial_ends_at: null }, now)).toEqual([]);
    expect(shellBanners(b('suspended'), null, now)).toEqual([]);
  });

  it('builds language and theme links on the same page', () => {
    expect(localeSwitchHref('/fa/provider/reviews', 'x=1', 'en')).toBe('/en/provider/reviews?x=1');
    expect(localeSwitchHref('/en', '', 'fa')).toBe('/fa');
    expect(themeHref('/fa/provider/dashboard', 'x=1', 'dark')).toBe('/fa/provider/dashboard?x=1&theme=dark');
  });
});

describe('opening a notification from a push click (PP13.T2)', () => {
  const n = (template_key: string, type: string | null, id = 'x 1') => ({ template_key, reference: type ? { type, id } : null });
  it('opens an approval request in the approvals tab for P+, and the review for staff', () => {
    expect(notificationPagePath('en', 'provider_manager', n('review.approval_needed', 'review'))).toBe(
      '/en/provider/reviews?t=approvals&a=x%201',
    );
    expect(notificationPagePath('fa', 'provider_owner', n('review.approval_reminder', 'review'))).toBe(
      '/fa/provider/reviews?t=approvals&a=x%201',
    );
    expect(notificationPagePath('en', 'provider_staff', n('review.approval_needed', 'review'))).toBe('/en/provider/reviews?r=x%201');
    expect(notificationPagePath('en', 'provider_staff', n('review.received', 'review'))).toBe('/en/provider/reviews?r=x%201');
  });
  it('opens a dispute (P+), an appointment request, and nothing for other references', () => {
    expect(notificationPagePath('en', 'provider_owner', n('review.dispute_updated', 'dispute'))).toBe(
      '/en/provider/reviews?t=disputes&d=x%201',
    );
    expect(notificationPagePath('en', 'provider_staff', n('review.dispute_updated', 'dispute'))).toBeNull();
    expect(notificationPagePath('en', 'provider_staff', n('appointment.request_received', 'appointment'))).toBe(
      '/en/provider/requests?r=x%201',
    );
    expect(notificationPagePath('en', 'provider_owner', n('community.reply', 'post'))).toBeNull();
    expect(notificationPagePath('en', 'provider_owner', n('system.notice', null))).toBeNull();
  });
});
