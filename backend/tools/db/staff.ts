// Staff accounts without the admin console (backend S12; admin console OQ-10 and BR-05).
//
// bootstrap: the first run of a deployment creates, if they do not exist, as many base staff accounts as the pilot
// needs (four ADM per owner decision DQ-16: three main administrators and one backup administrator whose holder and
// credentials are not disclosed, so that four-eyes changes and the recovery of an ADM (two other ADM approve) work even
// when one administrator is away; one MOD and one CRV; SUP is optional). It never changes an existing account: a staff member who exists is reported, and later role changes go
// through admin.platform_role_grant with a second approver (4EYES). It runs in every environment; outside dev the
// accounts come from a spec file and get a generated one-time password that is printed once.
//
// create / list / prune: development helpers (create and prune refuse outside dev; list is read-only and runs anywhere).
//
// break-glass: resets one staff account's security keys and recovery codes from the server shell, with a reason
// (backend S16a, DQ-04; deploy.md "Lost security key, fewer than two other admins").
//
// Passwords (backend S26a, DQ-25): with --file, a new account gets the owner's initial password from
// CARPAL_STAFF_INITIAL_PASSWORD (backend.env; never printed or logged), else a generated one-time password printed
// once. Either way the account must change it at its first console sign-in (password_change_required, after the code
// sent to its email) within 7 days; after that the initial password is refused and `pnpm staff:bootstrap --reissue
// <email>` sets a new one. The development accounts (no --file, dev only), and dev without an initial password, keep
// DEV_STAFF_PASSWORD without the flag.
//
// New accounts are active with a verified email (the bootstrap is the operator's statement that the address is
// right), a password and the platform roles. They have no passkey: the first sign-in on the console asks for the
// password, a code sent to that email and a device-bound passkey (contract 1.3.0, auth.passkey_enrol). Rows are
// written as the worker in the system context, as the test fixtures do, and every creation is audited.
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { writeAudit } from '#libs/audit/index.js';
import { uuidv7, type CryptoServices } from '#libs/crypto/index.js';
import type { TxRunner, TxScope } from '#libs/tenancy/index.js';
import { breakGlass, StaffRecoveryCodes } from '#modules/identity/application/staff-security.js';
import type { CarpalEnv } from './config.js';

/** The contract's role codes (40 §0.5) and their 52 RoleMembership.role values. */
export const ROLE_CODES = {
  ADM: 'platform_admin',
  MOD: 'platform_moderator',
  SUP: 'platform_support',
  CRV: 'platform_community_reviewer',
} as const;
export type RoleCode = keyof typeof ROLE_CODES;
const CODE_OF = Object.fromEntries(Object.entries(ROLE_CODES).map(([code, role]) => [role, code])) as Record<string, RoleCode>;

/**
 * Pilot minimum (admin console OQ-10, owner decision DQ-16): four ADM (three main administrators and one undisclosed
 * backup administrator: four-eyes changes need a second ADM, an ADM recovery needs two other ADM), one MOD, one CRV for
 * Path 2 reviews.
 */
export const MINIMUM: Readonly<Record<RoleCode, number>> = { ADM: 4, MOD: 1, CRV: 1, SUP: 0 };

/** Development accounts: one per role plus the pilot's four ADM (DQ-16; admin console BR-05), all with the same password. */
export const DEV_STAFF_PASSWORD = 'carpal-staff-dev-password';
export const DEV_STAFF: readonly StaffSpec[] = [
  { email: 'adm1@staff.carpals.test', name: 'Dev Admin One', roles: ['ADM'] },
  { email: 'adm2@staff.carpals.test', name: 'Dev Admin Two', roles: ['ADM'] },
  { email: 'mod1@staff.carpals.test', name: 'Dev Moderator', roles: ['MOD'] },
  { email: 'crv1@staff.carpals.test', name: 'Dev Community Reviewer', roles: ['CRV'] },
  { email: 'sup1@staff.carpals.test', name: 'Dev Support', roles: ['SUP'] },
  { email: 'adm3@staff.carpals.test', name: 'Dev Admin Three', roles: ['ADM'] },
  { email: 'adm-backup@staff.carpals.test', name: 'Dev Backup Admin', roles: ['ADM'] },
];

/** Recorded as the accepted terms and privacy versions: staff did not accept the consumer texts by signing up. */
export const BOOTSTRAP_POLICY_VERSION = 'staff-bootstrap';

const SpecSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    name: z.string().trim().min(2).max(100),
    roles: z
      .array(z.enum(['ADM', 'MOD', 'SUP', 'CRV']))
      .min(1)
      .max(4),
    locale: z.enum(['fa', 'en']).optional(),
    /** Development only: a password of 12-128 characters (SEC-AU-7). */
    password: z.string().min(12).max(128).optional(),
  })
  .strict();
export type StaffSpec = z.input<typeof SpecSchema>;
type Spec = z.output<typeof SpecSchema>;

/** Validates a spec file's content: a JSON array of at most 50 accounts with unique emails. */
export function parseSpec(json: unknown, env: CarpalEnv): Spec[] {
  const parsed = z.array(SpecSchema).min(1).max(50).safeParse(json);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  [${i.path.join('.')}] ${i.message}`);
    throw new Error(`Invalid staff spec:\n${lines.join('\n')}`);
  }
  const specs = parsed.data.map((s) => ({ ...s, roles: [...new Set(s.roles)] }));
  const seen = new Set<string>();
  for (const s of specs) {
    if (seen.has(s.email)) throw new Error(`Invalid staff spec: ${s.email} is listed twice`);
    seen.add(s.email);
    if (s.password !== undefined && env !== 'dev')
      throw new Error(`Invalid staff spec: ${s.email} has a password; passwords in a file are refused outside dev (CARPAL_ENV=${env})`);
  }
  return specs;
}

/** Role counts below the pilot minimum, e.g. ["ADM: 1 of 2"]. A person may hold several roles. */
export function shortfall(specs: readonly { roles: readonly string[] }[]): string[] {
  return (Object.keys(MINIMUM) as RoleCode[])
    .filter((code) => MINIMUM[code] > 0)
    .map((code) => ({ code, have: specs.filter((s) => s.roles.includes(code)).length }))
    .filter(({ code, have }) => have < MINIMUM[code])
    .map(({ code, have }) => `${code}: ${have} of ${MINIMUM[code]}`);
}

export type StaffCommand =
  | { kind: 'bootstrap'; file?: string }
  | { kind: 'reissue'; email: string }
  | { kind: 'create'; spec: StaffSpec }
  | { kind: 'list' }
  | { kind: 'prune'; domain: string; prefixes: string[] }
  | { kind: 'break-glass'; email: string; reason: string };

/** Prefixes of the accounts the console's tests create (bff.int.test.ts, tests/e2e/staff.ts). */
export const TEST_STAFF_PREFIXES = ['e2e-', 'bff-int-'] as const;

const USAGE = [
  'Usage:',
  '  pnpm staff:bootstrap [--file <spec.json>]   create the base staff accounts that do not exist (any environment;',
  '                                              without --file: the development accounts, dev only)',
  '  pnpm staff:bootstrap --reissue <email>      a new initial password for a staff account that has not changed',
  '                                              its initial one yet (expired after 7 days; any environment)',
  '  pnpm dev:staff create --email <e> --name <n> --roles ADM,MOD,SUP,CRV [--locale fa|en] [--password <p>]   (dev only)',
  '  pnpm dev:staff list                         staff accounts and their roles',
  '  pnpm dev:staff prune --domain <d> --prefix e2e-[,bff-int-]   (dev only) retire the test accounts <prefix>…@<d>',
  "  pnpm staff:break-glass --email <e> --reason <text>   reset a staff account's security keys and recovery codes",
  '                                              (any environment, on the server shell; DQ-04, deploy.md)',
].join('\n');

export function parseStaffArgs(argv: readonly string[]): StaffCommand {
  const [command, ...rest] = argv;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i]!;
    const v = rest[i + 1];
    if (!k.startsWith('--') || v === undefined || v.startsWith('--')) throw new Error(`Expected --name value pairs, got "${k}"\n${USAGE}`);
    flags.set(k.slice(2), v);
  }
  const only = (...allowed: string[]) => {
    const extra = [...flags.keys()].filter((k) => !allowed.includes(k));
    if (extra.length) throw new Error(`Unknown option --${extra[0]} for ${command}\n${USAGE}`);
  };
  switch (command) {
    case 'bootstrap': {
      only('file', 'reissue');
      if (flags.has('reissue')) {
        if (flags.has('file')) throw new Error(`--reissue and --file do not go together\n${USAGE}`);
        const email = flags.get('reissue')!.trim().toLowerCase();
        if (!z.email().max(254).safeParse(email).success) throw new Error(`--reissue needs a staff email\n${USAGE}`);
        return { kind: 'reissue', email };
      }
      return flags.has('file') ? { kind: 'bootstrap', file: flags.get('file')! } : { kind: 'bootstrap' };
    }
    case 'create': {
      only('email', 'name', 'roles', 'locale', 'password');
      const roles = (flags.get('roles') ?? '')
        .split(',')
        .map((r) => r.trim().toUpperCase())
        .filter(Boolean);
      return {
        kind: 'create',
        spec: {
          email: flags.get('email') ?? '',
          name: flags.get('name') ?? '',
          roles: roles as RoleCode[],
          ...(flags.has('locale') ? { locale: flags.get('locale') as 'fa' | 'en' } : {}),
          ...(flags.has('password') ? { password: flags.get('password')! } : {}),
        },
      };
    }
    case 'list':
      only();
      return { kind: 'list' };
    case 'prune': {
      only('domain', 'prefix');
      const domain = (flags.get('domain') ?? '').trim().toLowerCase();
      const prefixes = [
        ...new Set(
          (flags.get('prefix') ?? '')
            .split(',')
            .map((p) => p.trim().toLowerCase())
            .filter(Boolean),
        ),
      ];
      // A domain alone would match every staff account of it (the development accounts too): a prefix is required.
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new Error(`prune needs --domain <domain>, e.g. staff.carpals.test\n${USAGE}`);
      if (prefixes.length === 0 || prefixes.some((p) => !/^[a-z0-9][a-z0-9._-]{1,30}$/.test(p)))
        throw new Error(`prune needs --prefix of 2-31 letters, digits, '.', '_' or '-' (comma-separated), e.g. e2e-\n${USAGE}`);
      return { kind: 'prune', domain, prefixes };
    }
    case 'break-glass': {
      only('email', 'reason');
      const email = (flags.get('email') ?? '').trim().toLowerCase();
      const reason = (flags.get('reason') ?? '').trim();
      if (!z.email().max(254).safeParse(email).success) throw new Error(`break-glass needs --email <staff email>\n${USAGE}`);
      if (reason.length < 3 || reason.length > 500) throw new Error(`break-glass needs --reason of 3-500 characters\n${USAGE}`);
      return { kind: 'break-glass', email, reason };
    }
    default:
      throw new Error(USAGE);
  }
}

export interface StaffResult {
  email: string;
  roles: RoleCode[];
  /** adopted (T2.2 F8): an existing account without any password (the database install's CARPAL_ADMIN_EMAIL account) got one. */
  status: 'created' | 'exists' | 'adopted';
  /** Created or adopted accounts only: the password to hand over (dev: the known development password; never the initial one). */
  password?: string;
  /** Created or adopted accounts only: where the password came from (S26a). initial and generated must be changed at first sign-in. */
  passwordSource?: PasswordSource;
}

/** dev: the development password or the spec's (dev only); initial: CARPAL_STAFF_INITIAL_PASSWORD; generated: printed once. */
export type PasswordSource = 'dev' | 'initial' | 'generated';

/** DQ-25: how long an initial or one-time password may be used before it must be reissued. */
export const INITIAL_PASSWORD_DAYS = 7;

export interface StaffDeps {
  tx: TxRunner;
  crypto: CryptoServices;
  env: CarpalEnv;
  /**
   * The owner's initial password (CARPAL_STAFF_INITIAL_PASSWORD, S26a, DQ-25): 8-128 characters, accepted below
   * SEC-AU-7 only as a password that must be changed at the first sign-in. Never printed or logged.
   */
  initialPassword?: string | null;
  now?: () => Date;
}

/** DQ-25 limits of the initial password itself (the new one must meet SEC-AU-7). */
export function checkInitialPassword(p: string | null | undefined): string | null {
  if (p === undefined || p === null || p === '') return null;
  if (p.length < 8 || p.length > 128) throw new Error('CARPAL_STAFF_INITIAL_PASSWORD must have 8-128 characters');
  if (/^\s|\s$/.test(p)) throw new Error('CARPAL_STAFF_INITIAL_PASSWORD must not start or end with a space');
  return p;
}

/**
 * Creates every spec'd account that does not exist yet. Existing accounts are left exactly as they are, except the
 * installed CARPAL_ADMIN_EMAIL state (pending_verification, no sign-in method at all), which is adopted (T2.2 F8). `devAccounts`:
 * the built-in development list (dev only), which keeps DEV_STAFF_PASSWORD without a forced change.
 */
export async function bootstrapStaff(deps: StaffDeps, specs: readonly Spec[], o: { devAccounts?: boolean } = {}): Promise<StaffResult[]> {
  const out: StaffResult[] = [];
  for (const spec of specs) out.push(await createOne(deps, spec, o.devAccounts ?? false));
  return out;
}

function passwordFor(deps: StaffDeps, spec: Spec, devAccounts: boolean): { password: string; source: PasswordSource } {
  if (spec.password !== undefined) return { password: spec.password, source: 'dev' };
  if (devAccounts && deps.env === 'dev') return { password: DEV_STAFF_PASSWORD, source: 'dev' };
  const initial = checkInitialPassword(deps.initialPassword);
  if (initial) return { password: initial, source: 'initial' };
  // Dev without an initial password keeps the known development password (no forced change), as before S26a.
  if (deps.env === 'dev') return { password: DEV_STAFF_PASSWORD, source: 'dev' };
  return { password: randomBytes(18).toString('base64url'), source: 'generated' };
}

async function createOne(deps: StaffDeps, spec: Spec, devAccounts: boolean): Promise<StaffResult> {
  const { password, source } = passwordFor(deps, spec, devAccounts);
  const forced = source !== 'dev';
  const now = deps.now?.() ?? new Date();
  const hash = await deps.crypto.passwords.hash(password);
  return deps.tx.run({ actorType: 'system' }, async (scope) => {
    const existing = await scope.db
      .selectFrom('identity.user_accounts')
      .select(['id', 'status'])
      .where('email', '=', spec.email)
      .where('deleted_at', 'is', null)
      .where('status', '<>', 'deleted')
      .forUpdate()
      .executeTakeFirst();
    if (existing) {
      // T2.2 F8: the database install creates the CARPAL_ADMIN_EMAIL account (pending_verification, platform_admin) with
      // no credential at all. Bootstrap takes such an account over: it gets the password (forced change) and the spec's
      // missing roles. Only that state is taken over (pending_verification and no sign-in method of any kind): any other
      // existing account, e.g. one with only a passkey or a phone, is left exactly as it is.
      const anyMethod = await scope.db
        .selectFrom('identity.authentication_methods')
        .select('id')
        .where('user_id', '=', existing.id)
        .executeTakeFirst();
      if (anyMethod || existing.status !== 'pending_verification')
        return { email: spec.email, roles: await rolesOf(scope, existing.id), status: 'exists' as const };
      await scope.db
        .updateTable('identity.user_accounts')
        .set({ status: 'active', email_verified_at: new Date() })
        .where('id', '=', existing.id)
        .execute();
      await insertPasswordMethod(scope, existing.id, spec.email, hash, forced, now);
      const had = await rolesOf(scope, existing.id);
      const added = spec.roles.filter((r) => !had.includes(r));
      for (const code of added) await insertRole(scope, existing.id, code);
      await writeAudit(scope, {
        action: 'staff.bootstrap_adopted',
        entityType: 'user_account',
        entityId: existing.id,
        reason: `staff bootstrap took over an account without a password (T2.2 F8); password ${source}${forced ? ', change required at first sign-in' : ''}`,
        next: [...had, ...added].join(','),
      });
      return {
        email: spec.email,
        roles: [...had, ...added],
        status: 'adopted' as const,
        passwordSource: source,
        ...(source === 'initial' ? {} : { password }),
      };
    }
    const id = uuidv7();
    await scope.db
      .insertInto('identity.user_accounts')
      .values({
        id,
        full_name: spec.name,
        display_name: spec.name.slice(0, 50).trim().length >= 2 ? spec.name.slice(0, 50).trim() : null,
        email: spec.email,
        locale: spec.locale ?? 'fa',
        status: 'active',
        email_verified_at: new Date(),
        terms_version: BOOTSTRAP_POLICY_VERSION,
        privacy_policy_version: BOOTSTRAP_POLICY_VERSION,
      })
      .execute();
    await insertPasswordMethod(scope, id, spec.email, hash, forced, now);
    for (const code of spec.roles) await insertRole(scope, id, code);
    await writeAudit(scope, {
      action: 'staff.bootstrap_created',
      entityType: 'user_account',
      entityId: id,
      reason: `first-run staff bootstrap (admin console OQ-10); password ${source}${forced ? ', change required at first sign-in' : ''}`,
      next: spec.roles.join(','),
    });
    // The owner's initial password is never handed back (it is known to the owner and lives in backend.env only).
    return {
      email: spec.email,
      roles: spec.roles,
      status: 'created' as const,
      passwordSource: source,
      ...(source === 'initial' ? {} : { password }),
    };
  });
}

async function insertPasswordMethod(
  scope: TxScope,
  userId: string,
  email: string,
  hash: string,
  forced: boolean,
  now: Date,
): Promise<void> {
  await scope.db
    .insertInto('identity.authentication_methods')
    .values({
      user_id: userId,
      method_type: 'email_password',
      identifier: email,
      credential_reference: hash,
      status: 'active',
      // S26a (DQ-25): changed at the first console sign-in, within 7 days.
      password_change_required: forced,
      initial_password_expires_at: forced ? new Date(now.getTime() + INITIAL_PASSWORD_DAYS * 86_400_000) : null,
    })
    .execute();
}

async function insertRole(scope: TxScope, userId: string, code: RoleCode): Promise<void> {
  await scope.db
    .insertInto('identity.role_memberships')
    .values({ user_id: userId, role: ROLE_CODES[code], status: 'active', joined_at: new Date() })
    .execute();
}

export interface ReissueResult {
  email: string;
  roles: RoleCode[];
  passwordSource: Exclude<PasswordSource, 'dev'>;
  /** Generated passwords only (printed once). */
  password?: string;
  expiresAt: Date;
}

/**
 * S26a (DQ-25): a new initial password, valid 7 more days, for a staff account that has not yet changed its initial or
 * one-time password (e.g. it expired). Refused for an account that already chose its own password: that one recovers
 * through the console (auth.staff_recovery_*) or break glass. Audited as actor system (staff.initial_password_reissued).
 */
export async function reissueInitialPassword(deps: StaffDeps, email: string): Promise<ReissueResult> {
  const initial = checkInitialPassword(deps.initialPassword);
  const password = initial ?? randomBytes(18).toString('base64url');
  const source: 'initial' | 'generated' = initial ? 'initial' : 'generated';
  const hash = await deps.crypto.passwords.hash(password);
  const expiresAt = new Date((deps.now?.() ?? new Date()).getTime() + INITIAL_PASSWORD_DAYS * 86_400_000);
  return deps.tx.run({ actorType: 'system' }, async (scope) => {
    const user = await scope.db
      .selectFrom('identity.user_accounts')
      .select(['id'])
      .where('email', '=', email.trim().toLowerCase())
      .where('deleted_at', 'is', null)
      .where('status', '<>', 'deleted')
      .forUpdate()
      .executeTakeFirst();
    if (!user) throw new Error(`no account with the email ${email}`);
    const roles = await rolesOf(scope, user.id);
    if (roles.length === 0) throw new Error(`${email} has no active platform role (not staff, or disabled)`);
    const method = await scope.db
      .selectFrom('identity.authentication_methods')
      .select(['id', 'password_change_required'])
      .where('user_id', '=', user.id)
      .where('method_type', '=', 'email_password')
      .where('status', '=', 'active')
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!method) throw new Error(`${email} has no password yet; run pnpm staff:bootstrap --file with this account in the spec`);
    if (!method.password_change_required)
      throw new Error(`${email} already chose its own password; use the console account recovery or pnpm staff:break-glass`);
    await scope.db
      .updateTable('identity.authentication_methods')
      .set({ credential_reference: hash, initial_password_expires_at: expiresAt })
      .where('id', '=', method.id)
      .execute();
    await writeAudit(scope, {
      action: 'staff.initial_password_reissued',
      entityType: 'user_account',
      entityId: user.id,
      reason: 'server command staff:bootstrap --reissue (DQ-25)',
      next: `password ${source}; valid until ${expiresAt.toISOString()}`,
    });
    return { email, roles, passwordSource: source, ...(source === 'generated' ? { password } : {}), expiresAt };
  });
}

async function rolesOf(scope: TxScope, userId: string): Promise<RoleCode[]> {
  const rows = await scope.db
    .selectFrom('identity.role_memberships')
    .select('role')
    .where('user_id', '=', userId)
    .where('organization_id', 'is', null)
    .where('role', 'like', 'platform\\_%')
    .where('status', '=', 'active')
    .where('deleted_at', 'is', null)
    .execute();
  return rows
    .map((r) => CODE_OF[r.role])
    .filter((c): c is RoleCode => !!c)
    .sort();
}

/** Every account with an active platform role. */
export async function listStaff(deps: Pick<StaffDeps, 'tx'>): Promise<{ email: string; roles: RoleCode[]; passkeys: number }[]> {
  return deps.tx.run(
    { actorType: 'system' },
    async (scope) => {
      const rows = await scope.db
        .selectFrom('identity.role_memberships as m')
        .innerJoin('identity.user_accounts as u', 'u.id', 'm.user_id')
        .select(['u.id', 'u.email', 'm.role'])
        .where('m.organization_id', 'is', null)
        .where('m.role', 'like', 'platform\\_%')
        .where('m.status', '=', 'active')
        .where('m.deleted_at', 'is', null)
        .where('u.deleted_at', 'is', null)
        .orderBy('u.email')
        .execute();
      const keys = await scope.db
        .selectFrom('identity.authentication_methods')
        .select(['user_id'])
        .where('method_type', '=', 'webauthn')
        .where('status', '=', 'active')
        .where('deleted_at', 'is', null)
        .where('user_id', 'in', rows.length ? rows.map((r) => r.id) : ['00000000-0000-0000-0000-000000000000'])
        .execute();
      const byUser = new Map<string, { email: string; roles: RoleCode[]; passkeys: number }>();
      for (const r of rows) {
        const e = byUser.get(r.id) ?? { email: r.email, roles: [], passkeys: keys.filter((k) => k.user_id === r.id).length };
        const code = CODE_OF[r.role];
        if (code) e.roles.push(code);
        byUser.set(r.id, e);
      }
      return [...byUser.values()].map((e) => ({ ...e, roles: e.roles.sort() }));
    },
    { readOnly: true },
  );
}

const likeLiteral = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Development only (R-15): retires the staff accounts the console's tests leave behind (one per run, e.g.
 * e2e-adm-…@staff.carpals.test), so `pnpm dev:staff list` and the console's staff directory stay readable. Nothing is
 * deleted physically, because audit entries, four-eyes requests and moderation rows still name these accounts: their
 * platform roles are removed, their keys and passwords disabled, their pending four-eyes requests expired and the
 * account marked deleted (its sign-in identifier stays taken; test addresses are unique per run). Audited as actor
 * system, one entry per account.
 */
export async function pruneStaff(
  deps: Pick<StaffDeps, 'tx' | 'env'>,
  domain: string,
  prefixes: readonly string[],
): Promise<{ email: string; roles: RoleCode[] }[]> {
  assertDev(deps.env, 'dev:staff prune');
  if (prefixes.length === 0) throw new Error('prune needs at least one prefix');
  const suffix = `@${domain}`;
  return deps.tx.run({ actorType: 'system' }, async (scope) => {
    const candidates = await scope.db
      .selectFrom('identity.user_accounts')
      .select(['id', 'email'])
      .where((eb) => eb.or(prefixes.map((p) => eb('email', 'like', `${likeLiteral(p)}%${likeLiteral(suffix)}`))))
      .where('deleted_at', 'is', null)
      .where('status', '<>', 'deleted')
      .orderBy('email')
      .forUpdate()
      .execute();
    const out: { email: string; roles: RoleCode[] }[] = [];
    for (const u of candidates) {
      // LIKE is checked again here: only an exact "<prefix>…@<domain>" address (no subdomain) is pruned.
      if (!u.email.endsWith(suffix) || !prefixes.some((p) => u.email.startsWith(p))) continue;
      const memberships = await scope.db
        .selectFrom('identity.role_memberships')
        .select(['id', 'role'])
        .where('user_id', '=', u.id)
        .where('organization_id', 'is', null)
        .where('role', 'like', 'platform\\_%')
        .where('deleted_at', 'is', null)
        .execute();
      if (memberships.length === 0) continue; // not a staff account
      const now = new Date();
      const reason = 'dev:staff prune (test account)';
      await scope.db
        .updateTable('identity.role_memberships')
        .set({ status: 'removed', deleted_at: now, deletion_reason: reason })
        .where(
          'id',
          'in',
          memberships.map((m) => m.id),
        )
        .execute();
      await scope.db
        .updateTable('identity.authentication_methods')
        .set({ status: 'disabled' })
        .where('user_id', '=', u.id)
        .where('deleted_at', 'is', null)
        .execute();
      await scope.db
        .updateTable('admin.pending_admin_changes')
        .set({ status: 'expired' })
        .where('requested_by', '=', u.id)
        .where('status', '=', 'pending')
        .execute();
      await scope.db
        .updateTable('identity.user_accounts')
        .set({ status: 'deleted', deleted_at: now, deletion_reason: reason })
        .where('id', '=', u.id)
        .execute();
      const roles = [...new Set(memberships.map((m) => CODE_OF[m.role]).filter((c): c is RoleCode => !!c))].sort();
      await writeAudit(scope, {
        action: 'staff.dev_pruned',
        entityType: 'user_account',
        entityId: u.id,
        reason,
        previous: roles.join(','),
        next: 'deleted',
      });
      out.push({ email: u.email, roles });
    }
    return out;
  });
}

export interface BreakGlassResult {
  email: string;
  roles: RoleCode[];
  /** WebAuthn credentials and open recovery codes disabled. */
  keys: number;
  codes: number;
  /** Other active administrators: they get the notice; under two, an ADM cannot recover through the console (DQ-16). */
  otherAdmins: number;
}

/**
 * Break glass (backend S16a, DQ-04; replaces the "SQL on the server" fallback of R-08): when a staff member lost their
 * security key and fewer than two other administrators can approve a recovery, an operator on the server shell
 * disables the account's keys and recovery codes, with a reason, audited as actor system. The next console sign-in
 * enrols a key again with the password and a code sent to the account's email. The running backend ends the
 * account's sessions and tells the account and every other active administrator (event staff.break_glass).
 * Refused for an unknown account and for an account without an active platform role (disabled staff come back
 * through admin.staff_enable first).
 */
export async function breakGlassStaff(deps: Pick<StaffDeps, 'tx' | 'crypto'>, email: string, reason: string): Promise<BreakGlassResult> {
  return deps.tx.run({ actorType: 'system' }, async (scope) => {
    const user = await scope.db
      .selectFrom('identity.user_accounts')
      .select(['id'])
      .where('email', '=', email.trim().toLowerCase())
      .where('deleted_at', 'is', null)
      .where('status', '<>', 'deleted')
      .forUpdate()
      .executeTakeFirst();
    if (!user) throw new Error(`no account with the email ${email}`);
    const roles = await rolesOf(scope, user.id);
    if (roles.length === 0)
      throw new Error(`${email} has no active platform role (not staff, or disabled: enable it in the console first)`);
    const done = await breakGlass(scope, new StaffRecoveryCodes(deps.crypto), user.id, reason);
    const others = await scope.db
      .selectFrom('identity.role_memberships')
      .select((eb) => eb.fn.count<string>('user_id').distinct().as('n'))
      .where('organization_id', 'is', null)
      .where('role', '=', 'platform_admin')
      .where('status', '=', 'active')
      .where('deleted_at', 'is', null)
      .where('user_id', '<>', user.id)
      .executeTakeFirstOrThrow();
    return { email, roles, ...done, otherAdmins: Number(others.n) };
  });
}

export function assertDev(env: CarpalEnv, what: string): void {
  if (env !== 'dev')
    throw new Error(`${what} only runs with CARPAL_ENV=dev (this is ${env}); use pnpm staff:bootstrap --file <spec.json>.`);
}
