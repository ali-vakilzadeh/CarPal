// Demo providers of the rehearsal (BE-Integration-plan T1.08; tools/load/demo-providers.ts):
//   pnpm load:seed-providers --owner <email> [--count 3] [--create-owner] [--out tools/load/data/providers.json] [--allow-non-dev]
//   pnpm load:seed-providers --owner <email> --remove [--allow-non-dev]
// Publishes up to five clearly-marked demo garages in Tehran owned by an existing test-team account, or unpublishes
// them all (--remove). It boots its own API app on a loopback port (no data directory, so no lock, no relay and no
// scheduler: the running backend's relay indexes what it publishes) with the built-in offline geocoder, so no Neshan
// call is made.
// --create-owner makes the owner account first when it is missing (CARPAL_DEMO_OWNER_PASSWORD, never printed).
// Never in production; outside dev only with --allow-non-dev (the rehearsal server).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadConfig } from '#libs/config/index.js';
import { FixtureGeocoder, Geocoder } from '#libs/geo/index.js';
import { createTestApp } from '../../apps/testing/test-app.js';
import { ensureOwner, MAX_DEMOS, removeDemoProviders, seedDemoProviders } from './demo-providers.js';

interface Args {
  owner: string;
  count: number;
  out: string;
  remove: boolean;
  createOwner: boolean;
  allowNonDev: boolean;
}

const USAGE = `usage: pnpm load:seed-providers --owner <email> [--count 1-${MAX_DEMOS}] [--create-owner] [--out <file>] [--remove] [--allow-non-dev]`;

function parseArgs(argv: string[]): Args {
  const a: Args = { owner: '', count: 3, out: 'tools/load/data/providers.json', remove: false, createOwner: false, allowNonDev: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === '--owner') a.owner = argv[++i] ?? '';
    else if (v === '--count') a.count = Number(argv[++i]);
    else if (v === '--out') a.out = argv[++i] ?? a.out;
    else if (v === '--remove') a.remove = true;
    else if (v === '--create-owner') a.createOwner = true;
    else if (v === '--allow-non-dev') a.allowNonDev = true;
    else throw new Error(`unknown argument ${v}\n${USAGE}`);
  }
  if (!/^[^@\s]+@[^@\s]+$/.test(a.owner)) throw new Error(USAGE);
  if (!Number.isInteger(a.count) || a.count < 1 || a.count > MAX_DEMOS) throw new Error(USAGE);
  return a;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const env = loadConfig().env;
  if (env === 'prod') throw new Error('demo providers are never seeded in production');
  if (env !== 'dev' && !args.allowNonDev)
    throw new Error(`CARPAL_ENV is ${env}: pass --allow-non-dev on the rehearsal server only (never production)`);
  const app = await createTestApp({
    host: 'api',
    // This in-process instance only (never the running backend): its fixture tokens carry no DPoP proof, so strict
    // auth would refuse them; production is refused above.
    env: { CARPAL_GEOCODER: 'unconfigured', CARPAL_STRICT_AUTH: '0' },
    providers: [{ provide: Geocoder, useValue: new FixtureGeocoder() }],
  });
  try {
    if (args.createOwner && !args.remove) {
      const password = process.env.CARPAL_DEMO_OWNER_PASSWORD?.trim() ?? '';
      if (!password) throw new Error('--create-owner needs CARPAL_DEMO_OWNER_PASSWORD (at least 12 characters)');
      console.log(
        (await ensureOwner(app, args.owner, password)) ? `owner ${args.owner} created` : `owner ${args.owner} exists (kept as it is)`,
      );
    }
    const results = args.remove ? await removeDemoProviders(app, args.owner) : await seedDemoProviders(app, args.owner, args.count);
    for (const r of results) console.log(`${r.status.padEnd(11)} ${r.id}  ${r.name}`);
    if (!results.length) console.log('no demo providers');
    if (!args.remove) {
      const out = resolve(args.out);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, `${JSON.stringify({ city: 'tehran', providers: results }, null, 2)}\n`);
      console.log(`written to ${out}; the running backend indexes them within a few seconds`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
