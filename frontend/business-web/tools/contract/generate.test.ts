// PP1.T3: the portal's contract output (organization operations and the role table from the sec lines).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import {
  MEMBERSHIP_ROLES,
  ORG_CONTRACT,
  ORG_OPERATIONS,
  RELATIVE_GROUP_TABLE,
  ROLE_TABLE,
  type OrgInput,
  type OrgResponse,
} from '@/lib/api/generated';
import { PATHS, contractProblems, generateFiles, selectOperations, sharedContractOf, staleFiles, toOrgOperation, type Registry } from './generate';

const registry = (): Registry => JSON.parse(readFileSync(PATHS.registry, 'utf8')) as Registry;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('organization contract generation (PP1.T3)', () => {
  it('src/lib/api/generated is up to date with the backend registry and the shared contract', () => {
    expect(contractProblems(registry())).toEqual([]);
  });

  it('selects the 214 operations of contract 1.5.0 that have an organization route, all on the api host', () => {
    const ops = selectOperations(registry());
    expect(ops.size).toBe(214);
    expect(ORG_CONTRACT).toMatchObject({ version: '1.5.0', orgOperationCount: 214 });
    for (const op of ops.values()) expect(op.path === '/v1/orgs/{org_id}' || op.path.startsWith('/v1/orgs/{org_id}/')).toBe(true);
    // Nothing of the admin plane.
    expect(Object.keys(ORG_OPERATIONS).some((id) => id.startsWith('admin.'))).toBe(false);
    expect(Object.values(ORG_OPERATIONS).some((op) => op.sec.includes('STF'))).toBe(false);
  });

  it('parses role groups, qualifiers and the tags the portal acts on', () => {
    expect(ORG_OPERATIONS['org.members_list']).toMatchObject({ method: 'GET', path: '/v1/orgs/{org_id}/members', groups: ['FC', 'M+'] });
    expect(ORG_OPERATIONS['org.consents_grant']).toMatchObject({ groups: ['O+'], aal2: true, idempotent: true });
    expect(ORG_OPERATIONS['org.get'].groups).toEqual(['ANY']);
    expect(ORG_OPERATIONS['ai.fleet_suggestions']).toMatchObject({ groups: ['F+'], async: true });
    // ORG(…) or DRV: an assigned fleet driver.
    expect(Object.values(ORG_OPERATIONS).filter((op) => op.driver)).toHaveLength(18);
  });

  it('builds the role table from the fixed groups; O+, M+ and ANY stay per group', () => {
    expect(MEMBERSHIP_ROLES).toContain('provider_owner');
    expect(MEMBERSHIP_ROLES).toContain('fleet_driver');
    expect(ROLE_TABLE.provider_owner).toContain('provider.profile_put');
    expect(ROLE_TABLE.provider_staff).toContain('provider.profile_get');
    expect(ROLE_TABLE.provider_staff).not.toContain('provider.profile_put');
    expect(RELATIVE_GROUP_TABLE['M+']).toContain('org.members_list');
    expect(RELATIVE_GROUP_TABLE.ANY).toContain('org.get');
    for (const ids of Object.values(ROLE_TABLE))
      for (const id of ids) expect(ORG_OPERATIONS[id].groups.some((g) => !['O+', 'M+', 'ANY'].includes(g))).toBe(true);
  });

  it('refuses an organization route with a principal it does not know', () => {
    const op = registry().operations.find((o) => o.opId === 'org.members_list')!;
    const bad = structuredClone(op);
    bad.routes.find((r) => r.path.startsWith('/v1/orgs/'))!.security.principals = [[{ tag: 'STF', args: ['ADM'] }]];
    expect(() => toOrgOperation(bad)).toThrow(/ORG/);
  });

  it('fails the check when operations.json changes', () => {
    const changed = registry();
    const op = changed.operations.find((o) => o.opId === 'org.members_list')!;
    op.routes.find((r) => r.path.startsWith('/v1/orgs/'))!.security.principals = [[{ tag: 'ORG', args: ['O+'] }]];
    const out = mkdtempSync(join(tmpdir(), 'web-contract-'));
    dirs.push(out);
    for (const [name, content] of generateFiles(registry())) writeFileSync(join(out, name), content);
    expect(staleFiles(generateFiles(changed), out)).toEqual(['operations.ts', 'roles.ts']);
    // A new Docs/40 version also fails: the shared contract and the expected version no longer match.
    const bumped = { ...registry(), contractVersion: '1.6.0', sourceSha256: '0'.repeat(64) };
    expect(contractProblems(bumped, { ...PATHS, out }).length).toBeGreaterThanOrEqual(2);
  });

  it('reads the CONTRACT constant of the shared package', () => {
    expect(sharedContractOf('export const CONTRACT = {"version":"1.2.0","sourceSha256":"ab"} as const;')).toEqual({
      version: '1.2.0',
      sourceSha256: 'ab',
    });
    expect(sharedContractOf('nothing here')).toBeNull();
  });

  it('types inputs and responses through @carpal/api-contracts', () => {
    expectTypeOf<OrgResponse<'org.members_list'>>().not.toBeNever();
    expectTypeOf<OrgInput<'org.consents_grant'>>().not.toBeNever();
  });
});
