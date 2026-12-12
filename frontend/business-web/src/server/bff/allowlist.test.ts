// Copied from pwa/src/server/bff/allowlist.test.ts (PP1.T2): the portal audience (consumer routes plus every
// organization route, SEC-WEB-5) instead of the PWA's named Workshop list.
import { OPERATIONS, type OperationRoute } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import { PortalAllowlist, isCanonicalPath, isConsumerRoute, isOrgRoute } from './allowlist';

const allowlist = new PortalAllowlist();
const opOf = (method: string, path: string) => {
  const m = allowlist.match(method, path);
  return m.kind === 'ok' ? m.route.opId : m.kind;
};
const ORG = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const allRoutes: OperationRoute[] = Object.values(OPERATIONS).flatMap((op): readonly OperationRoute[] => op.routes);

describe('portal allowlist (SEC-WEB-5: {me}, {pub}, consumer, {org})', () => {
  it('holds exactly the consumer routes and the organization routes of the registry, all on the api host', () => {
    const expected = allRoutes.filter((r) => isConsumerRoute(r) || isOrgRoute(r)).length;
    expect(allowlist.routes).toHaveLength(expected);
    expect(allowlist.routes.every((r) => r.route.host === 'api')).toBe(true);
    // Every organization route of the registry is in (provider, vendor, fleet and the organization itself).
    expect(allowlist.routes.filter((r) => isOrgRoute(r.route))).toHaveLength(allRoutes.filter(isOrgRoute).length);
  });

  it('never admits an admin-plane, auth-host or storage operation', () => {
    for (const r of allowlist.routes) expect(['admin-api', 'auth', 'storage'], r.opId).not.toContain(r.route.host);
    const admin = Object.keys(OPERATIONS).filter((id) => id.startsWith('admin.'));
    expect(admin.length).toBeGreaterThan(0);
    expect(allowlist.routes.some((r) => admin.includes(r.opId))).toBe(false);
  });

  it('matches consumer operations by method and path', () => {
    expect(opOf('GET', '/v1/me')).toBe('me.get');
    expect(opOf('GET', '/v1/config/client')).toBe('config.client');
    expect(opOf('GET', '/v1/public/orgs/0193/reviews')).toBe('public.org_reviews');
  });

  it('forwards organization operations on their organization route', () => {
    expect(opOf('GET', `/v1/orgs/${ORG}/members`)).toBe('org.members_list');
    expect(opOf('GET', `/v1/orgs/${ORG}/provider/profile`)).toBe('provider.profile_get');
    expect(opOf('POST', `/v1/orgs/${ORG}/provider/appointments/${ORG}/transitions`)).toBe('provider.appointments_transition');
    expect(opOf('GET', `/v1/orgs/${ORG}/provider/customer-notes`)).toBe('provider.customer_notes_list');
    expect(opOf('GET', `/v1/orgs/${ORG}/fleet/dashboard`)).toBe('fleet.dashboard');
    expect(opOf('GET', `/v1/orgs/0193/fleet/vehicles/0194/issues`)).toBe('issues.list');
  });

  it('admits what the dashboard and requests read (PP5)', () => {
    expect(opOf('GET', `/v1/jobs/${ORG}`)).toBe('jobs.get');
    expect(opOf('GET', `/v1/insights/${ORG}`)).toBe('ai.insight_get');
    expect(opOf('GET', `/v1/orgs/${ORG}/provider/appointments`)).toBe('provider.appointments_list');
    expect(opOf('GET', `/v1/orgs/${ORG}/provider/appointments/${ORG}`)).toBe('provider.appointments_get');
    expect(opOf('POST', `/v1/orgs/${ORG}/provider/appointments/${ORG}/ai/suggestions`)).toBe('ai.appointment_suggestions');
    expect(opOf('GET', `/v1/orgs/${ORG}/provider/insights`)).toBe('provider.insights_get');
    expect(opOf('GET', `/v1/orgs/${ORG}/provider/calendar`)).toBe('provider.calendar');
    expect(opOf('GET', `/v1/orgs/${ORG}/ai/suggestions`)).toBe('ai.suggestions_list');
  });

  it('prefers literal segments over parameters', () => {
    for (const r of allowlist.routes) {
      const literal = r.route.path;
      if (literal.includes('{')) continue;
      expect(opOf(r.method, literal), literal).toBe(r.opId);
    }
  });

  it('refuses admin and auth-host routes and unknown paths', () => {
    expect(opOf('GET', '/v1/admin/flags')).toBe('not_found');
    expect(opOf('POST', '/v1/auth/signin')).toBe('not_found');
    expect(opOf('POST', '/oauth/token')).toBe('not_found');
    expect(opOf('GET', '/v1/me/')).toBe('not_found');
    expect(opOf('GET', `/v1/orgs/${ORG}/no-such-thing`)).toBe('not_found');
  });

  it('reports the allowed methods of a known path', () => {
    expect(allowlist.match('DELETE', '/v1/me')).toEqual({ kind: 'method_not_allowed', allow: expect.arrayContaining(['GET']) });
  });
});

describe('isCanonicalPath', () => {
  it.each([
    ['/v1/me', true],
    ['/v1/public/providers/reza-auto', true],
    ['/v1/public/providers/%D8%B1%D8%B6%D8%A7', true],
    ['/v1/me/../admin', false],
    ['/v1/me/./x', false],
    ['/v1/me//x', false],
    ['/v1/me/%2e%2e/admin', false],
    ['/v1/me%2Fvehicles', false],
    ['/v1/me%5cvehicles', false],
    ['/v1/me\\x', false],
    ['/v1/mé', false],
    ['/v1/me/', false],
  ])('%s → %s', (path, ok) => {
    expect(isCanonicalPath(path)).toBe(ok);
  });
});

describe('business set-up operations (PP3)', () => {
  const PP3 = [
    'me.get',
    'onboarding.list',
    'onboarding.update',
    'onboarding.accept_terms',
    'policy.current',
    'org.create',
    'org.get',
    'org.update',
    'org.consents_grant',
    'provider.profile_get',
    'provider.profile_put',
    'org.locations_list',
    'org.location_create',
    'org.location_update',
    'org.location_pin_check',
    'geo.reverse',
    'provider.service_categories_list',
    'provider.coverage_list',
  ] as const;
  it.each(PP3)('forwards %s', (id) => {
    const route = OPERATIONS[id].routes[0]!;
    const path = route.path.replace(/\{[a-z_]+\}/g, (p) => (p === '{flow_type}' ? 'provider' : p === '{policy_key}' ? 'terms' : ORG));
    expect(opOf(OPERATIONS[id].method, path)).toBe(id);
  });
});

describe('licence and publish operations (PP4b)', () => {
  it.each([
    ['GET', `/v1/orgs/${ORG}/verifications`, 'org.verifications_list'],
    ['POST', `/v1/orgs/${ORG}/verifications`, 'org.verification_submit'],
    ['POST', `/v1/orgs/${ORG}/provider/publish`, 'provider.publish'],
  ] as const)('forwards %s %s', (method, path, id) => {
    expect(OPERATIONS[id].routes[0]!.path.replace(/\{[a-z_]+\}/g, ORG)).toBe(path);
    expect(opOf(method, path)).toBe(id);
  });
});
