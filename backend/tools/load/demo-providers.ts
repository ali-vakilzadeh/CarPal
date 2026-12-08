// Demo providers of the rehearsal (BE-Integration-plan T1.08): a few published garages in the pilot city, so search,
// the map pins and appointment requests have somewhere to go before real providers sign up. They are made through
// the API, exactly as a provider would make one (org → location → profile → services → coverage → publish →
// availability), by an in-process API app on its own port; the running backend's outbox relay indexes them.
//
// Every demo provider is test data you can see: the name starts with DEMO_PREFIX, the description says it is not a
// real business, and the contact is a .test address that never receives mail. They belong to one test-team account
// (--owner), which receives the appointment requests in the provider portal. remove unpublishes them (search and
// the map drop them at once); a later seed publishes the same organizations again rather than making new ones.
import { sql } from 'kysely';
import { writeAudit } from '#libs/audit/index.js';
import { CryptoServices, uuidv7 } from '#libs/crypto/index.js';
import { findDocument, recordAcceptances, versionInForce } from '#modules/identity/application/policy-texts.js';
import type { TestApp } from '../../apps/testing/test-app.js';

type Json = Record<string, unknown>;

export const DEMO_PREFIX = 'CarPal Demo · ';
/** Tehran centre (libs/geo/geocoder.ts): every demo location lies within about 4 km of it. */
const CENTRE = { lat: 35.6892, lng: 51.389 };

interface Demo {
  name: string;
  fa: string;
  offset: [number, number];
  /** Service system slugs (first match wins; a missing one is skipped). */
  systems: string[];
  type: string;
}

const DEMOS: Demo[] = [
  { name: 'Brakes & Suspension', fa: 'ترمز و جلوبندی', offset: [0.012, -0.018], systems: ['brake', 'suspension'], type: 'garage' },
  { name: 'Engine & Tune-up', fa: 'موتور و تیون‌آپ', offset: [-0.015, 0.01], systems: ['engine', 'brake'], type: 'garage' },
  {
    name: 'Electrical & Diagnostics',
    fa: 'برق و عیب‌یابی',
    offset: [0.02, 0.025],
    systems: ['electric', 'diagnostic', 'brake'],
    type: 'garage',
  },
  { name: 'Quick Service', fa: 'سرویس سریع', offset: [-0.025, -0.02], systems: ['maintenance', 'oil', 'brake'], type: 'garage' },
  {
    name: 'Tyres & Alignment',
    fa: 'لاستیک و تنظیم فرمان',
    offset: [0.03, -0.005],
    systems: ['tyre', 'tire', 'wheel', 'brake'],
    type: 'garage',
  },
];
export const MAX_DEMOS = DEMOS.length;

export interface DemoResult {
  id: string;
  name: string;
  locationId: string;
  status: 'created' | 'republished' | 'published' | 'unpublished' | 'absent';
}

interface Owner {
  id: string;
  email: string;
}

async function ok(res: { status: number; text: string; body: Json }, what: string): Promise<Json> {
  if (res.status < 200 || res.status > 299) throw new Error(`${what}: ${res.status} ${res.text.slice(0, 400)}`);
  return res.body;
}

function client(app: TestApp, token: string) {
  const idem = () => ({ 'idempotency-key': uuidv7() });
  return {
    post: (path: string, body?: unknown) =>
      app.request<Json>({ method: 'POST', path, token, headers: idem(), ...(body !== undefined ? { body } : {}) }),
    put: (path: string, body: unknown) => app.request<Json>({ method: 'PUT', path, token, body, headers: idem() }),
  };
}

async function findOwner(app: TestApp, email: string): Promise<Owner> {
  const row = await app.fixtures.worker.run({ actorType: 'system' }, ({ db }) =>
    db
      .selectFrom('identity.user_accounts')
      .select(['id', 'email', 'status'])
      .where('email', '=', email.toLowerCase())
      .where('deleted_at', 'is', null)
      .executeTakeFirst(),
  );
  if (!row) throw new Error(`${email}: no such account (sign it up in the PWA first, or pass --create-owner)`);
  if (row.status !== 'active') throw new Error(`${email}: the account is ${row.status}, not active`);
  return { id: row.id, email: row.email! };
}

/**
 * Creates the test-team owner account when it does not exist (--create-owner): active, email verified, the terms and
 * privacy versions in force accepted, and an email password (never printed), as tools/load/seed-users.ts does. Mail
 * is not delivered on the rehearsal server, so a normal sign-up cannot finish there. An existing account is left as
 * it is. Returns whether it was created.
 */
export async function ensureOwner(app: TestApp, email: string, password: string): Promise<boolean> {
  const address = email.toLowerCase();
  if (password.length < 12) throw new Error('the owner password must have at least 12 characters');
  const hash = await new CryptoServices(app.config.secrets.master).passwords.hash(password);
  return app.fixtures.worker.run({ actorType: 'system' }, async (scope) => {
    const found = await scope.db
      .selectFrom('identity.user_accounts')
      .select('id')
      .where('email', '=', address)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (found) return false;
    const inForce = async (key: 'terms' | 'privacy') => {
      const doc = await findDocument(scope, app.config.region, key);
      return doc ? ((await versionInForce(scope, doc.id)) ?? null) : null;
    };
    const [terms, privacy] = [await inForce('terms'), await inForce('privacy')];
    const id = uuidv7();
    await scope.db
      .insertInto('identity.user_accounts')
      .values({
        id,
        full_name: 'CarPal Test Team',
        display_name: 'Test Team',
        email: address,
        locale: 'fa',
        status: 'active',
        email_verified_at: new Date(),
        terms_version: terms?.policy_version ?? '1.0',
        privacy_policy_version: privacy?.policy_version ?? '1.0',
      })
      .execute();
    await recordAcceptances(
      scope,
      id,
      [terms?.id, privacy?.id].filter((x): x is string => !!x),
      'signup',
    );
    await scope.db
      .insertInto('identity.authentication_methods')
      .values({ user_id: id, method_type: 'email_password', identifier: address, credential_reference: hash, status: 'active' })
      .execute();
    await writeAudit(scope, {
      action: 'demo.owner_seeded',
      entityType: 'user_account',
      entityId: id,
      reason: 'test-team owner of the demo providers (BE-Integration-plan T1.08)',
    });
    return true;
  });
}

/** The owner's existing demo organizations, by name, with their primary location and publication state. */
async function existing(app: TestApp, owner: Owner): Promise<Map<string, { id: string; locationId: string; published: boolean }>> {
  const { rows } = await app.fixtures.worker.run({ actorType: 'system' }, ({ db }) =>
    sql<{ id: string; name: string; location_id: string | null; public_status: string | null }>`
      SELECT o.id, o.name,
             (SELECT l.id FROM organization.organization_locations l
               WHERE l.organization_id = o.id AND l.deleted_at IS NULL ORDER BY l.is_primary DESC, l.id LIMIT 1) AS location_id,
             p.public_status
        FROM organization.organizations o
        JOIN identity.role_memberships m ON m.organization_id = o.id AND m.user_id = ${owner.id} AND m.status = 'active'
        LEFT JOIN organization.provider_profiles p ON p.organization_id = o.id
       WHERE o.deleted_at IS NULL AND o.name LIKE ${`${DEMO_PREFIX}%`}`.execute(db),
  );
  const out = new Map<string, { id: string; locationId: string; published: boolean }>();
  for (const r of rows)
    if (r.location_id) out.set(r.name, { id: r.id, locationId: r.location_id, published: r.public_status === 'published' });
  return out;
}

async function nodes(app: TestApp): Promise<{ systems: { id: string; slug: string }[]; brands: string[] }> {
  return app.fixtures.worker.run({ actorType: 'system' }, async ({ db }) => {
    const all = await db
      .selectFrom('taxonomy.taxonomy_nodes')
      .select(['id', 'slug', 'type'])
      .where('status', '=', 'active')
      .where('deleted_at', 'is', null)
      .where('type', 'in', ['service_system', 'vehicle_brand'])
      .orderBy('sort_order')
      .orderBy('id')
      .execute();
    return {
      systems: all.filter((n) => n.type === 'service_system').map((n) => ({ id: n.id, slug: n.slug })),
      brands: all
        .filter((n) => n.type === 'vehicle_brand')
        .map((n) => n.id)
        .slice(0, 8),
    };
  });
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;

/** Publishes `count` demo providers owned by `ownerEmail`; existing ones are kept (and published again if they were removed). */
export async function seedDemoProviders(app: TestApp, ownerEmail: string, count: number): Promise<DemoResult[]> {
  if (count < 1 || count > MAX_DEMOS) throw new Error(`count must be 1-${MAX_DEMOS}`);
  const owner = await findOwner(app, ownerEmail);
  const c = client(app, await app.fixtures.token({ id: owner.id, email: owner.email, platformRoles: [] }));
  const have = await existing(app, owner);
  const tax = await nodes(app);
  if (!tax.systems.length || !tax.brands.length) throw new Error('the taxonomy has no service systems or vehicle brands');
  const out: DemoResult[] = [];
  for (const d of DEMOS.slice(0, count)) {
    const name = `${DEMO_PREFIX}${d.name}`;
    const prv = (id: string) => `/v1/orgs/${id}/provider`;
    const found = have.get(name);
    if (found) {
      if (!found.published) await ok(await c.post(`${prv(found.id)}/publish`), `${name}: publish`);
      out.push({ id: found.id, name, locationId: found.locationId, status: found.published ? 'published' : 'republished' });
      continue;
    }
    const org = await ok(
      await c.post('/v1/orgs', { name, organization_type: 'provider', contact_email: 'demo-provider@demo.carpal.test' }),
      `${name}: org`,
    );
    const id = org.id as string;
    const pin = { lat: round(CENTRE.lat + d.offset[0]), lng: round(CENTRE.lng + d.offset[1]) };
    const loc = await ok(
      await c.post(`/v1/orgs/${id}/locations`, {
        address_line_1: `${d.name} demo address (not a real business)`,
        city: 'Tehran',
        country: 'IR',
        pin,
        public_address_visibility: 'approximate',
        timezone: 'Asia/Tehran',
        is_primary: true,
      }),
      `${name}: location`,
    );
    await ok(
      await c.put(`${prv(id)}/profile`, {
        provider_type: d.type,
        service_modes: ['in_shop'],
        price_tier: 'mid_range',
        warranty_offered: false,
        description_translations: {
          en: `Demo provider for the CarPal test edition: not a real business. ${d.name}.`,
          fa: `ارائه‌دهنده نمایشی نسخه آزمایشی کارپال؛ کسب‌وکار واقعی نیست. ${d.fa}.`,
        },
        contact_channels: [{ type: 'email', value: 'demo-provider@demo.carpal.test', preferred: true }],
        languages_spoken: ['fa', 'en'],
      }),
      `${name}: profile`,
    );
    const picked = new Set<string>();
    for (const want of d.systems) {
      const s = tax.systems.find((x) => x.slug.includes(want) && !picked.has(x.id));
      if (s) picked.add(s.id);
    }
    if (!picked.size) picked.add(tax.systems[0]!.id);
    for (const node of picked)
      await ok(
        await c.post(`${prv(id)}/service-categories`, { taxonomy_node_id: node, experience_level: 'advanced', visibility: 'public' }),
        `${name}: service`,
      );
    await ok(
      await c.post(`${prv(id)}/coverage`, { items: tax.brands.map((b) => ({ brand_node_id: b, coverage_level: 'standard' })) }),
      `${name}: coverage`,
    );
    await ok(await c.post(`${prv(id)}/publish`), `${name}: publish`);
    // Saturday to Thursday, 09:00-17:00 (Friday closed), so the availability calendar has slots.
    for (const day of [6, 0, 1, 2, 3, 4])
      await ok(
        await c.post(`${prv(id)}/availability-rules`, {
          location_id: loc.id,
          day_of_week: day,
          start_time: '09:00',
          end_time: '17:00',
          slot_duration_minutes: 60,
          max_concurrent_appointments: 1,
        }),
        `${name}: availability`,
      );
    out.push({ id, name, locationId: loc.id as string, status: 'created' });
  }
  return out;
}

/** Unpublishes every demo provider of the owner: search and the map drop them. */
export async function removeDemoProviders(app: TestApp, ownerEmail: string): Promise<DemoResult[]> {
  const owner = await findOwner(app, ownerEmail);
  const c = client(app, await app.fixtures.token({ id: owner.id, email: owner.email, platformRoles: [] }));
  const out: DemoResult[] = [];
  for (const [name, o] of await existing(app, owner)) {
    if (o.published)
      await ok(await c.post(`/v1/orgs/${o.id}/provider/unpublish`, { reason: 'Demo provider removed (T1.08)' }), `${name}: unpublish`);
    out.push({ id: o.id, name, locationId: o.locationId, status: 'unpublished' });
  }
  return out;
}
