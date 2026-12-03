// Load-test accounts (BE-Integration-plan T1.11, data generator for S-03..S-05 and S-09/S-10):
//   pnpm load:seed-users <count> [--out <file>] [--domain load.carpal.test] [--allow-non-dev]
// Creates <count> active car owner accounts load-<n>@<domain> with a verified email, one shared password and the
// terms and privacy versions in force accepted (as auth.signup records them, so the re-consent prompt stays empty),
// and writes { password, users[], vehicle } for the k6 scripts (tools/load/README.md). Existing accounts are kept and
// listed again, so a second run tops up. vehicle: a brand and model pair from the taxonomy for vehicles.create.
//
// The accounts are seeded here, not signed up through /id, because nobody can read the email codes on the rehearsal
// server. The .test domain (RFC 2606) never receives mail. Outside dev the tool refuses without --allow-non-dev (the
// rehearsal server only: never production). Rows are written as the worker in the system context and audited, as
// the staff bootstrap does (tools/db/staff.ts).
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sql } from 'kysely';
import { writeAudit } from '#libs/audit/index.js';
import { loadConfig } from '#libs/config/index.js';
import { CryptoServices, uuidv7 } from '#libs/crypto/index.js';
import { Database } from '#libs/db/index.js';
import { TxRunner } from '#libs/tenancy/index.js';
import { findDocument, recordAcceptances, versionInForce } from '#modules/identity/application/policy-texts.js';

interface Args {
  count: number;
  out: string;
  domain: string;
  allowNonDev: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { count: 0, out: 'tools/load/data/users.json', domain: 'load.carpal.test', allowNonDev: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === '--out') a.out = argv[++i] ?? a.out;
    else if (v === '--domain') a.domain = argv[++i] ?? a.domain;
    else if (v === '--allow-non-dev') a.allowNonDev = true;
    else if (/^\d+$/.test(v)) a.count = Number(v);
    else throw new Error(`unknown argument ${v}`);
  }
  if (a.count < 1 || a.count > 5000)
    throw new Error('usage: pnpm load:seed-users <count 1-5000> [--out <file>] [--domain <d>] [--allow-non-dev]');
  if (!/\.test$/.test(a.domain)) throw new Error('--domain must end in .test (RFC 2606): load accounts must never receive mail');
  return a;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  if (config.env !== 'dev' && !args.allowNonDev)
    throw new Error(`CARPAL_ENV is ${config.env}: pass --allow-non-dev on the rehearsal server only (never production)`);
  const database = new Database(config, 'carpal_worker', { applicationName: 'carpal-load-seed', max: 2 });
  const tx = new TxRunner(database);
  const crypto = new CryptoServices(config.secrets.master);
  // One password for every load account (written to the output file, which stays on the load machine).
  const password = process.env.CARPAL_LOAD_PASSWORD?.trim() || `load-${randomBytes(12).toString('base64url')}`;
  const hash = await crypto.passwords.hash(password);
  try {
    const { terms, privacy, vehicle } = await tx.run({ actorType: 'system' }, async (scope) => {
      const inForce = async (key: 'terms' | 'privacy') => {
        const doc = await findDocument(scope, config.region, key);
        return doc ? ((await versionInForce(scope, doc.id)) ?? null) : null;
      };
      const pair = await sql<{ brand_node_id: string; model_node_id: string }>`
        SELECT b.id AS brand_node_id, m.id AS model_node_id
          FROM taxonomy.taxonomy_nodes m JOIN taxonomy.taxonomy_nodes b ON b.id = m.parent_id
         WHERE m.type = 'vehicle_model' AND b.type = 'vehicle_brand' AND m.deleted_at IS NULL AND b.deleted_at IS NULL
           AND m.status = 'active' AND b.status = 'active'
         ORDER BY b.sort_order, m.sort_order LIMIT 1`.execute(scope.db);
      return { terms: await inForce('terms'), privacy: await inForce('privacy'), vehicle: pair.rows[0] ?? null };
    });
    let created = 0;
    const users: { email: string }[] = [];
    for (let n = 1; n <= args.count; n++) {
      const email = `load-${String(n).padStart(4, '0')}@${args.domain}`;
      users.push({ email });
      const made = await tx.run({ actorType: 'system' }, async (scope) => {
        const existing = await scope.db
          .selectFrom('identity.user_accounts')
          .select('id')
          .where('email', '=', email)
          .where('deleted_at', 'is', null)
          .executeTakeFirst();
        if (existing) return false;
        const id = uuidv7();
        await scope.db
          .insertInto('identity.user_accounts')
          .values({
            id,
            full_name: `Load Tester ${n}`,
            display_name: `Load ${n}`,
            email,
            locale: 'en',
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
          .values({ user_id: id, method_type: 'email_password', identifier: email, credential_reference: hash, status: 'active' })
          .execute();
        await writeAudit(scope, {
          action: 'load.account_seeded',
          entityType: 'user_account',
          entityId: id,
          reason: 'load-test account (BE-Integration-plan T1.11)',
        });
        return true;
      });
      if (made) created++;
    }
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ password, users, vehicle }, null, 2)}\n`, { mode: 0o600 });
    console.log(`${created} created, ${args.count - created} existed; ${users.length} accounts written to ${out}`);
    if (!vehicle) console.warn('No vehicle_brand/vehicle_model pair in the taxonomy: S-04 and S-05 cannot add vehicles.');
    if (process.env.CARPAL_LOAD_PASSWORD === undefined && created < args.count)
      console.warn('Some accounts existed: they keep the password of the run that created them (set CARPAL_LOAD_PASSWORD to keep one).');
  } finally {
    await database.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
