// T1.08 demo providers (tools/load/demo-providers.ts): seeded through the API for a test-team owner, found by search
// after one relay cycle, gone after remove, and published again (same organizations) by a second seed.
import type { INestApplicationContext } from '@nestjs/common';
import { FixtureGeocoder, Geocoder } from '#libs/geo/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PREFIX, ensureOwner, removeDemoProviders, seedDemoProviders } from '../../tools/load/demo-providers.js';
import type { Json } from './s4-support.js';
import { flush } from './s6-support.js';
import { createTestApp, createTestWorker, type TestApp } from './test-app.js';

let app: TestApp;
let worker: INestApplicationContext;

beforeAll(async () => {
  app = await createTestApp({
    host: 'api',
    env: { CARPAL_GEOCODER: 'unconfigured' },
    providers: [{ provide: Geocoder, useValue: new FixtureGeocoder() }],
  });
  worker = await createTestWorker({ infra: app.infra });
});
afterAll(async () => {
  await worker.close();
  await app.close();
});

async function found(ids: string[]): Promise<string[]> {
  const anon = await app.fixtures.anonymousToken();
  const res = await app.request<Json>({
    method: 'POST',
    path: '/v1/search',
    token: anon,
    body: { search_mode: 'providers', entry_point: 'search_box', location: { mode: 'chosen_city', city_key: 'tehran' } },
  });
  expect(res.status).toBe(200);
  const hits = new Set((res.body.results as Json[]).map((r) => (r.organization as Json).id as string));
  return ids.filter((id) => hits.has(id));
}

describe('T1.08 demo providers', () => {
  it('seed publishes marked providers in Tehran, remove takes them out of search, a re-seed republishes the same ones', async () => {
    const owner = await app.fixtures.user();
    await expect(seedDemoProviders(app, 'nobody@demo.carpal.test', 1)).rejects.toThrow(/no such account/);

    const seeded = await seedDemoProviders(app, owner.email, 2);
    expect(seeded.map((r) => r.status)).toEqual(['created', 'created']);
    expect(seeded.every((r) => r.name.startsWith(DEMO_PREFIX))).toBe(true);
    const ids = seeded.map((r) => r.id);
    await flush(app, worker);
    expect(await found(ids)).toEqual(ids);

    // Marked as test data in the public description (both languages).
    const desc = await app.fixtures.worker.run({ actorType: 'system' }, ({ db }) =>
      db
        .selectFrom('organization.provider_profiles')
        .select('description_translations')
        .where('organization_id', '=', ids[0]!)
        .executeTakeFirstOrThrow(),
    );
    expect(desc.description_translations).toMatchObject({
      en: expect.stringContaining('not a real business'),
      fa: expect.stringContaining('واقعی نیست'),
    });

    const removed = await removeDemoProviders(app, owner.email);
    expect(removed.map((r) => r.status).sort()).toEqual(['unpublished', 'unpublished']);
    await flush(app, worker);
    expect(await found(ids)).toEqual([]);

    const again = await seedDemoProviders(app, owner.email, 2);
    expect(again.map((r) => [r.id, r.status])).toEqual(ids.map((id) => [id, 'republished']));
    await flush(app, worker);
    expect(await found(ids)).toEqual(ids);
    expect((await seedDemoProviders(app, owner.email, 2)).map((r) => r.status)).toEqual(['published', 'published']);

    await removeDemoProviders(app, owner.email);
    await flush(app, worker);
  });

  it('--create-owner makes an active, verified owner with a password once, and keeps an existing one', async () => {
    // The fixture domain: integration accounts in the shared database stay out of the baseline count (tools/db).
    const email = `demo-owner-${Date.now()}@test.carpal.app`;
    await expect(ensureOwner(app, email, 'short')).rejects.toThrow(/12 characters/);
    expect(await ensureOwner(app, email, 'a-long-enough-password')).toBe(true);
    expect(await ensureOwner(app, email, 'a-long-enough-password')).toBe(false);
    const rows = await app.fixtures.worker.run({ actorType: 'system' }, (scope) =>
      scope.db
        .selectFrom('identity.user_accounts as u')
        .innerJoin('identity.authentication_methods as m', 'm.user_id', 'u.id')
        .select(['u.status', 'u.email_verified_at', 'm.method_type', 'm.credential_reference'])
        .where('u.email', '=', email)
        .execute(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'active', method_type: 'email_password' });
    expect(rows[0]!.email_verified_at).not.toBeNull();
    expect(rows[0]!.credential_reference).not.toContain('a-long-enough-password');

    const seeded = await seedDemoProviders(app, email, 1);
    expect(seeded.map((r) => r.status)).toEqual(['created']);
    await removeDemoProviders(app, email);
    await flush(app, worker);
  });
});
