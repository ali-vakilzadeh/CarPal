// The rules of the Settings pages (PP12.T2, T3): the tabs in the address, the notification matrix (same rows and
// channels as the PWA, whose account it is), which consent counts, and what a plan comparison shows.
import type {
  ConsentRecord,
  EntitlementKey,
  EntitlementValue,
  NotificationCategory,
  NotificationChannel,
  NotificationPreference,
  Plan,
  Subscription,
} from '@carpal/api-contracts';

export const SETTINGS_TABS = ['notifications', 'consents', 'plan'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const settingsTab = (raw: string | null): SettingsTab => SETTINGS_TABS.find((k) => k === raw) ?? 'notifications';
/** The address of a tab; Notifications is the bare page. */
export const settingsTabHref = (path: string, tab: SettingsTab) => (tab === 'notifications' ? path : `${path}?t=${tab}`);

// ------------------------------------------------------------------------------------------------- notifications

export const MATRIX_CATEGORIES = [
  'appointments',
  'reviews',
  'service_reminders',
  'inquiries',
  'community',
  'ai_suggestions',
  'marketing',
] as const satisfies readonly NotificationCategory[];
export const MATRIX_CHANNELS = ['in_app', 'push', 'email'] as const satisfies readonly NotificationChannel[];
export const FREQUENCIES = ['immediate', 'daily_digest', 'weekly_digest'] as const;
/** SMS exists for appointments and reminders only (contract 1.2.0). */
export const SMS_CATEGORIES: readonly NotificationCategory[] = ['appointments', 'service_reminders'];

export interface PreferenceChange {
  channel: NotificationChannel;
  category: NotificationCategory;
  enabled?: boolean;
  frequency?: NotificationPreference['frequency'];
}

export const findPreference = (items: readonly NotificationPreference[], channel: NotificationChannel, category: NotificationCategory) =>
  items.find((p) => p.channel === channel && p.category === category);

/** The whole list with one change in it: notification_prefs.put replaces every row. */
export function withPreference(items: readonly NotificationPreference[], c: PreferenceChange): NotificationPreference[] {
  const { channel, category, ...change } = c;
  const rows = findPreference(items, channel, category)
    ? items
    : [...items, { channel, category, enabled: false, frequency: 'immediate' as const }];
  return rows.map((p) => (p.channel === channel && p.category === category ? { ...p, ...change } : p));
}

// ------------------------------------------------------------------------------------------------------ consents

export const AI_CONSENT = 'provider_analytics_ai_use' as const;

/** The consent that counts now: given, not withdrawn and not past its end. */
export const activeConsent = (items: readonly ConsentRecord[], now: number): ConsentRecord | undefined =>
  items.find((c) => c.consent_type === AI_CONSENT && c.granted && !c.withdrawn_at && (!c.expires_at || Date.parse(c.expires_at) > now));

// ---------------------------------------------------------------------------------------------------------- plan

/** What a provider can see a difference in; the rest of the keys belongs to fleets. */
export const PROVIDER_ENTITLEMENTS = [
  'ai_tools_enabled',
  'appointment_capacity_tools_enabled',
  'advanced_analytics_enabled',
  'max_inventory_items',
  'inventory_bulk_import_enabled',
  'featured_placement_eligible',
  'export_enabled',
] as const satisfies readonly EntitlementKey[];

export type Entitled = EntitlementValue['value'] | undefined;
export const entitled = (items: readonly EntitlementValue[], key: EntitlementKey): Entitled => items.find((e) => e.key === key)?.value;
const has = (v: Entitled) => v === null || v === true || (typeof v === 'number' && v > 0);

/** True while the plan's features work; an ended or cancelled plan keeps its values but grants nothing. */
export const planRuns = (sub: Subscription | null): sub is Subscription => sub?.status === 'active' || sub?.status === 'trial';

/** The team size the business may have: CarPal's own limit when it set one, else the plan's. */
export function teamLimit(sub: Subscription): { max: number | null; override: boolean } {
  const own = entitled(sub.effective_entitlements, 'max_fleet_users');
  const override = own !== entitled(sub.plan.entitlements, 'max_fleet_users');
  return override && typeof own !== 'boolean' ? { max: own ?? null, override } : { max: sub.plan.max_users, override: false };
}

export interface CompareRow {
  key: 'max_users' | (typeof PROVIDER_ENTITLEMENTS)[number];
  /** The value in force for this business; absent without a running plan. */
  mine?: Entitled;
  override: boolean;
  plans: Entitled[];
}

/** The rows of the comparison; a feature that no plan and no own value gives is left out. */
export function compareRows(plans: readonly Plan[], sub: Subscription | null): CompareRow[] {
  const run = planRuns(sub) ? sub : null;
  const team = run ? teamLimit(run) : null;
  const rows: CompareRow[] = [
    { key: 'max_users', mine: team?.max, override: team?.override ?? false, plans: plans.map((p) => p.max_users) },
  ];
  for (const key of PROVIDER_ENTITLEMENTS) {
    const mine = run ? entitled(run.effective_entitlements, key) : undefined;
    const values = plans.map((p) => entitled(p.entitlements, key));
    if (!has(mine) && !values.some(has)) continue;
    rows.push({ key, mine, override: !!run && mine !== entitled(run.plan.entitlements, key), plans: values });
  }
  return rows;
}

/** The plans the owner may ask for: every one but the plan already in force (a trial can ask to keep its own plan). */
export const requestablePlans = (plans: readonly Plan[], sub: Subscription | null): Plan[] =>
  plans.filter((p) => sub?.status !== 'active' || p.plan_key !== sub.plan.plan_key);
