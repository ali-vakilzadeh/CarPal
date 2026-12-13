// Rules of the business set-up in the Web UI (provider plan PP3, Docs/11 Ch.2 P-ONB-01..08) without React: the eight
// steps, where a returning owner resumes, which business is being set up, and the profile to write. Adapted from
// pwa/src/features/provider/onboarding-model.ts: both apps save the same onboarding row (flow_type 'provider', one
// per user), and the step keys mean the same in both where they exist ('business', 'location', 'services', 'hours'),
// so an owner can start in one app and go on in the other. Neither app trusts a saved step past missing data.
import type {
  AppointmentType,
  ApprovalGatedStatus,
  AvailabilityRule,
  AvailabilityRuleWrite,
  Capability,
  CapabilityWrite,
  ContactChannel,
  Coverage,
  CoverageWrite,
  ExperienceLevel,
  HoursSpec,
  ServiceCategoryWrite,
  PriceTier,
  ProviderProfile,
  ProviderProfileWrite,
  ProviderType,
  ServiceMode,
} from '@carpal/api-contracts';
import type { Business } from '@/features/shell';

/** The eight steps of P-ONB-01..08; the keys are what onboarding.update saves as current_step. */
export const WEB_STEPS = ['business', 'location', 'services', 'brands', 'portfolio', 'hours', 'verification', 'preview'] as const;
export type WebStep = (typeof WEB_STEPS)[number];

export const isWebStep = (v: unknown): v is WebStep => typeof v === 'string' && (WEB_STEPS as readonly string[]).includes(v);
export const stepIndex = (s: WebStep) => WEB_STEPS.indexOf(s);

/** What the server already holds for the business being set up. */
export interface SetupFacts {
  hasProfile: boolean;
  locations: number;
  categories: number;
  brands: number;
}

/** The first step whose required data is missing; the last step when everything the profile needs exists. */
export function dataStep(f: SetupFacts): WebStep {
  if (!f.hasProfile) return 'business';
  if (f.locations === 0) return 'location';
  if (f.categories === 0) return 'services';
  if (f.brands === 0) return 'brands';
  return 'preview';
}

/**
 * Where an owner continues: the step asked for (the address) or else the saved step (onboarding.update current_step,
 * possibly saved by the Workshop app), but never past the first step whose data is missing. Without a usable step the
 * data decides. A new business (no facts) starts at step 1.
 */
export function resumeStep(wanted: string | null | undefined, saved: string | null | undefined, facts: SetupFacts | null): WebStep {
  if (!facts) return 'business';
  const cap = dataStep(facts);
  const pick = isWebStep(wanted) ? wanted : isWebStep(saved) ? saved : cap;
  return stepIndex(pick) < stepIndex(cap) ? pick : cap;
}

/**
 * The business being set up: an unpublished business (organization still 'draft') the user owns. The active business
 * wins when it is one; otherwise the first. null: a new business starts at step 1.
 */
export function pickDraft(businesses: readonly Business[], activeId: string | null): Business | null {
  const drafts = businesses.filter((b) => b.orgStatus === 'draft' && b.role === 'provider_owner');
  return drafts.find((b) => b.orgId === activeId) ?? drafts[0] ?? null;
}

/** Every business type (ProviderType), in the order of Docs/56 §2.1. */
export const PROVIDER_TYPES = [
  'independent_mechanic',
  'garage',
  'mobile_mechanic',
  'body_shop',
  'tire_wheel_specialist',
  'transmission_specialist',
  'ev_hybrid_specialist',
  'diagnostics_specialist',
  'detailing_reconditioning',
  'fleet_service_center',
] as const satisfies readonly ProviderType[];

export const PRICE_TIERS = ['unspecified', 'budget', 'mid_range', 'premium'] as const satisfies readonly PriceTier[];

/** Languages offered for "Languages spoken" (BCP 47; the pilot region's common ones). */
export const SPOKEN_LANGUAGES = ['fa', 'en', 'ar', 'az', 'ku', 'tr'] as const;

/** Channels a customer may prefer, besides the phone that is always kept. */
export const PREFERRED_CHANNELS = ['phone', 'whatsapp', 'email'] as const;
export type PreferredChannel = (typeof PREFERRED_CHANNELS)[number];

/** A mobile mechanic goes to the customer; everyone else works in the shop (as the Workshop app). */
export const serviceModesFor = (t: ProviderType): ServiceMode[] => (t === 'mobile_mechanic' ? ['mobile'] : ['in_shop']);

/** Country of a location from the region key ('ir-pilot' → 'IR'). */
export const regionCountry = (regionKey: string) => (regionKey.split('-')[0] ?? '').toUpperCase();

/** Default radius of a mobile mechanic (Docs/56 §2.11). */
export const DEFAULT_RADIUS_KM = 10;

/** The If-Match of a versioned record (SEC-IC-3: ETag "v<version>"). */
export const ifMatchOf = (version: number) => `"v${version}"`;

/** Text per language of the contract's Translations fields. */
export type Translations = Partial<Record<'en' | 'fa', string>>;

/** What step 1 edits of the profile. */
export interface ProfileChoices {
  type: ProviderType;
  /** E.164 phone. */
  phone: string;
  email: string;
  preferred: PreferredChannel;
  /** Per language; an empty text removes that language. */
  description: Translations;
  languages: readonly string[];
  priceTier: PriceTier;
}

/**
 * The profile to write: step 1's choices over what the profile already says. provider.profile_put replaces the whole
 * profile, so every field the step does not edit (years, amenities, warranty, response target, the service modes set
 * elsewhere, other contact channels) is carried over, as the Workshop app's write does for the fields it leaves alone.
 */
export function profileWrite(existing: ProviderProfile | null, c: ProfileChoices): ProviderProfileWrite {
  const keep: Partial<ProviderProfileWrite> = existing
    ? {
        years_in_business: existing.years_in_business,
        amenity_node_ids: existing.amenity_node_ids,
        warranty_policy_translations: existing.warranty_policy_translations,
        response_time_target: existing.response_time_target,
      }
    : {};
  const description: Translations = Object.fromEntries(
    Object.entries({ ...(existing?.description_translations ?? {}), ...c.description })
      .map(([k, v]) => [k, (v ?? '').trim()] as const)
      .filter(([, v]) => v !== ''),
  );
  // Phone and e-mail come from this step; WhatsApp is the phone number; a website and other channels stay.
  const others = (existing?.contact_channels ?? []).filter((x) => x.type !== 'phone' && x.type !== 'email' && x.type !== 'whatsapp');
  const channels: ContactChannel[] = [
    { type: 'phone', value: c.phone, preferred: c.preferred === 'phone' },
    ...(c.preferred === 'whatsapp' || existing?.contact_channels?.some((x) => x.type === 'whatsapp')
      ? [{ type: 'whatsapp' as const, value: c.phone, preferred: c.preferred === 'whatsapp' }]
      : []),
    ...(c.email ? [{ type: 'email' as const, value: c.email, preferred: c.preferred === 'email' }] : []),
    ...others.map((x) => ({ ...x, preferred: false })),
  ];
  return {
    ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined && v !== null)),
    provider_type: c.type,
    ...(Object.keys(description).length ? { description_translations: description } : {}),
    ...(c.languages.length ? { languages_spoken: [...c.languages] } : {}),
    service_modes: existing && existing.provider_type === c.type ? existing.service_modes : modesForNewType(existing, c.type),
    price_tier: c.priceTier,
    warranty_offered: existing?.warranty_offered ?? false,
    contact_channels: channels,
  };
}

/**
 * A new business type brings its base modes. Pick-up and travelling the shop chose on top of its old
 * type stay (the profile editor saves live), but a mode that was only the old type's base does not.
 */
function modesForNewType(existing: ProviderProfile | null, type: ProviderType): ServiceMode[] {
  const oldBase = existing ? serviceModesFor(existing.provider_type) : [];
  const chosen = (existing?.service_modes ?? []).filter((m) => (m === 'mobile' || m === 'pickup_dropoff') && !oldBase.includes(m));
  return [...new Set([...serviceModesFor(type), ...chosen])];
}

/** The channel the profile marks as preferred, as step 1 offers it. */
export function preferredOf(profile: ProviderProfile | null): PreferredChannel {
  const p = profile?.contact_channels?.find((c) => c.preferred)?.type;
  return p === 'whatsapp' || p === 'email' ? p : 'phone';
}

/** Service modes after step 2's choices: the shop or travelling base, plus pick-up and drop-off when offered. */
export function serviceModesWith(base: readonly ServiceMode[], o: { mobile: boolean; pickup: boolean }): ServiceMode[] {
  const out = new Set<ServiceMode>(base.filter((m) => m !== 'mobile' && m !== 'pickup_dropoff'));
  if (o.mobile) out.add('mobile');
  if (o.pickup) out.add('pickup_dropoff');
  if (!out.size) out.add('in_shop');
  return [...out];
}

/** The start page's address of a step (the business is the active one, kept by the shell). */
export const stepHref = (locale: string, step: WebStep) => `/${locale}/provider/start?step=${step}`;

/** The profile as provider.profile_put writes it, with other service modes (step 2): every other field is kept. */
export function profileWithModes(p: ProviderProfile, modes: readonly ServiceMode[]): ProviderProfileWrite {
  const write: ProviderProfileWrite = {
    provider_type: p.provider_type,
    description_translations: p.description_translations,
    years_in_business: p.years_in_business,
    languages_spoken: p.languages_spoken,
    amenity_node_ids: p.amenity_node_ids,
    service_modes: [...modes],
    contact_channels: p.contact_channels,
    price_tier: p.price_tier,
    warranty_offered: p.warranty_offered,
    warranty_policy_translations: p.warranty_policy_translations,
    response_time_target: p.response_time_target,
  };
  return Object.fromEntries(Object.entries(write).filter(([, v]) => v !== undefined && v !== null)) as ProviderProfileWrite;
}

/** Whether two lists of service modes hold the same modes. */
export const sameModes = (a: readonly ServiceMode[], b: readonly ServiceMode[]) => a.length === b.length && a.every((m) => b.includes(m));

// ---------------------------------------------------------------- 3. what you repair, 4. brands (PP3b)

/** Experience levels (ExperienceLevel), lowest first. */
export const EXPERIENCE_LEVELS = ['beginner', 'intermediate', 'advanced', 'specialist'] as const satisfies readonly ExperienceLevel[];
/** The level of a newly chosen repair until the owner picks another (as the Workshop app). */
export const DEFAULT_EXPERIENCE: ExperienceLevel = 'intermediate';

/** Rows of the approval-gated collections (service categories, coverage, capabilities). */
interface Gated {
  status: ApprovalGatedStatus;
}
/** What the owner offers: active rows. A pending AI suggestion is never shown or counted as offered. */
export const offeredRows = <R extends Gated>(rows: readonly R[]) => rows.filter((r) => r.status === 'active');
/** AI suggestions waiting for the owner's decision (provider.gated_decide). */
export const pendingRows = <R extends Gated>(rows: readonly R[]) => rows.filter((r) => r.status === 'pending_provider_approval');
/**
 * Rows that block creating the same combination again: active and pending ones (the backend answers DUPLICATE). A
 * rejected or inactive row is created again as self-declared.
 */
const blocking = <R extends Gated>(rows: readonly R[]) =>
  rows.filter((r) => r.status === 'active' || r.status === 'pending_provider_approval');

/** One repair the owner chose in step 3: a service system, its level and optional single tasks. */
export interface RepairChoice {
  systemId: string;
  level: ExperienceLevel;
  taskIds: readonly string[];
}

/**
 * Step 3's writes. A service category per system not yet in the catalog (what the profile and resume read), and a
 * self-declared capability per system and per chosen task without a brand (54 §2.1: confidence 0, "Offered"). Brands
 * are not multiplied into capabilities: the brands of step 4 are coverage. Combinations already saved or waiting as a
 * suggestion are left out; a suggestion is accepted through its Approve button, not by declaring it again.
 */
export function repairWrites(
  choices: readonly RepairChoice[],
  categories: readonly (Gated & { taxonomy_node_id: string })[],
  capabilities: readonly Capability[],
): { categories: ServiceCategoryWrite[]; capabilities: CapabilityWrite[] } {
  const hasCategory = new Set(blocking(categories).map((c) => c.taxonomy_node_id));
  const capKey = (system: string, task: string | null) => `${system}/${task ?? ''}`;
  const hasCap = new Set(
    blocking(capabilities)
      .filter((c) => !c.brand_node_id && !c.model_node_id && !c.series_node_id)
      .map((c) => capKey(c.service_system_node_id, c.service_task_node_id ?? null)),
  );
  const out = { categories: [] as ServiceCategoryWrite[], capabilities: [] as CapabilityWrite[] };
  for (const ch of choices) {
    if (!hasCategory.has(ch.systemId))
      out.categories.push({ taxonomy_node_id: ch.systemId, experience_level: ch.level, visibility: 'public' });
    for (const task of [null, ...ch.taskIds]) {
      if (hasCap.has(capKey(ch.systemId, task))) continue;
      out.capabilities.push({
        service_system_node_id: ch.systemId,
        ...(task ? { service_task_node_id: task } : {}),
        experience_level: ch.level,
        public_visibility: true,
      });
    }
  }
  return out;
}

/** A vehicle the business works on: a brand, optionally one model of it, optionally one series of that model. */
export interface VehicleKey {
  brand: string;
  model?: string;
  series?: string;
}

export const vehicleKey = (v: VehicleKey) => [v.brand, v.model ?? '', v.series ?? ''].join('/');
export const coverageVehicle = (c: Coverage): VehicleKey => ({
  brand: c.brand_node_id,
  ...(c.model_node_id ? { model: c.model_node_id } : {}),
  ...(c.series_node_id ? { series: c.series_node_id } : {}),
});

/** The level of coverage the web set-up writes (as the Workshop app's set-up). */
export const COVERAGE_LEVEL = 'standard' as const;
/** Rows per provider.coverage_create request (the contract's limit). */
export const COVERAGE_BATCH = 200;

/**
 * Step 4's coverage rows: the chosen vehicles not already saved or waiting as a suggestion (engine and fuel are not
 * asked here). Only the most specific choices are written (Docs/11 Ch.2 step 4: BMW → 3 Series → E90 covers the E90,
 * not every BMW): a brand with a chosen model under it, or a model with a chosen series, is not written on its own. A
 * series without its model is refused by the backend, so such a choice is dropped.
 */
export function coverageWrites(chosen: readonly VehicleKey[], existing: readonly Coverage[]): CoverageWrite[] {
  const have = new Set(blocking(existing).map((c) => vehicleKey(coverageVehicle(c))));
  const seen = new Set<string>();
  const out: CoverageWrite[] = [];
  const narrower = (v: VehicleKey) =>
    chosen.some((w) => w.brand === v.brand && (v.model ? !v.series && w.model === v.model && !!w.series : !!w.model));
  for (const v of chosen) {
    if (v.series && !v.model) continue;
    if (narrower(v)) continue;
    const k = vehicleKey(v);
    if (have.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push({
      brand_node_id: v.brand,
      ...(v.model ? { model_node_id: v.model } : {}),
      ...(v.series ? { series_node_id: v.series } : {}),
      coverage_level: COVERAGE_LEVEL,
    });
  }
  return out;
}

/** Skipped coverage rows that are a real problem: 'not_unique' only means the row is already there. */
export const coverageProblems = (skipped: readonly { index: number; code: string }[]) => skipped.filter((s) => s.code !== 'not_unique');

/** Items in groups of `size` (coverage_create takes up to 200 rows). */
export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Brands whose name contains the search text (case and Persian/Arabic letter forms ignored). */
export function matchName(name: string, search: string): boolean {
  const fold = (s: string) => s.toLocaleLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
  const q = fold(search);
  return q === '' || fold(name).includes(q);
}

// ---------------------------------------------------------------- 5. photos of your work (PP4.T1)

/** Photos of one job, Before and After together (the PWA's limit per showcase). */
export const MAX_JOB_PHOTOS = 10;
export const MIN_TITLE = 3;
export const MAX_TITLE = 140;

export interface PairedPhoto {
  media_asset_id: string;
  role: 'before' | 'after';
  pair_group_key: string;
  display_order: number;
}

/**
 * Before/After pairs in the order the photos were added (as pwa/src/features/provider/photos-model.ts): the n-th Before
 * with the n-th After under one pair key; a photo without a partner keeps its own key (media.attach needs one).
 */
export function pairPhotos(before: readonly string[], after: readonly string[]): PairedPhoto[] {
  const out: PairedPhoto[] = [];
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const key = `pair-${i + 1}`;
    if (before[i]) out.push({ media_asset_id: before[i]!, role: 'before', pair_group_key: key, display_order: out.length });
    if (after[i]) out.push({ media_asset_id: after[i]!, role: 'after', pair_group_key: key, display_order: out.length });
  }
  return out;
}

/** Today in the browser's calendar as YYYY-MM-DD (the latest job date allowed: PortfolioWrite.job_date is not future). */
export function todayIso(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** A job date may be empty or a day up to today. */
export const jobDateOk = (d: string, today: string) => d === '' || (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today);

// ---------------------------------------------------------------- 6. hours and appointments (PP4.T2)

export interface DayHours {
  /** 0 = Sunday … 6 = Saturday (backend availability rules). */
  day: number;
  open: boolean;
  start: string;
  end: string;
}

/**
 * The usual week of a workshop in the pilot region (Docs/11 Ch.2 step 6): Saturday to Wednesday 08:00-17:00, Thursday
 * 08:00-13:00, Friday closed.
 */
export function presetHours(): DayHours[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) =>
    day === 5
      ? { day, open: false, start: '08:00', end: '17:00' }
      : day === 4
        ? { day, open: true, start: '08:00', end: '13:00' }
        : { day, open: true, start: '08:00', end: '17:00' },
  );
}

/** Days in the order of the week of the language: Saturday first in Persian, Monday first in English. */
export function weekOrder(locale: string): number[] {
  return locale === 'fa' ? [6, 0, 1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6, 0];
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Open days whose times cannot be saved: a bad time, or a close that is not after the open. */
export function badDays(hours: readonly DayHours[]): number[] {
  return hours.filter((h) => h.open && (!HHMM.test(h.start) || !HHMM.test(h.end) || h.end <= h.start)).map((h) => h.day);
}

export const openDays = (hours: readonly DayHours[]) => hours.filter((h) => h.open);

/** The location's opening hours (Location.hours: what customers see and what completeness 'hours_set' reads). */
export function hoursSpec(hours: readonly DayHours[]): HoursSpec {
  return { weekly: openDays(hours).map((h) => ({ day_of_week: h.day, open: h.start, close: h.end })) };
}

/** The week as saved on the location (the first period of a day), or null when none is saved. */
export function hoursFromSpec(spec: HoursSpec | null | undefined): DayHours[] | null {
  if (!spec?.weekly?.length) return null;
  return [0, 1, 2, 3, 4, 5, 6].map((day) => {
    const w = spec.weekly.find((x) => x.day_of_week === day);
    return w ? { day, open: true, start: w.open, end: w.close } : { day, open: false, start: '08:00', end: '17:00' };
  });
}

/** Appointment types offered (AppointmentType), in the order of Docs/11 step 6. */
export const APPOINTMENT_TYPES = [
  'diagnosis',
  'repair',
  'inspection',
  'bodywork_estimate',
  'parts_installation',
] as const satisfies readonly AppointmentType[];

/** Slot lengths offered (AvailabilityRuleWrite.slot_duration_minutes 15-480). */
export const SLOT_CHOICES = [30, 45, 60, 90, 120] as const;
/** Buffers between appointments (buffer_minutes 0-240). */
export const BUFFER_CHOICES = [0, 15, 30, 60] as const;
export const MAX_CONCURRENT = 20;

/** How appointments fit into the open hours: the same on every open day. */
export interface Capacity {
  slotMinutes: number;
  types: AppointmentType[];
  bufferMinutes: number;
  concurrent: number;
}

/** One appointment at a time and no buffer: what every plan allows (the rest needs the capacity tools). */
export const DEFAULT_CAPACITY: Capacity = {
  slotMinutes: 60,
  types: ['diagnosis', 'repair', 'inspection'],
  bufferMinutes: 0,
  concurrent: 1,
};

/** A buffer or more than one appointment at a time needs appointment_capacity_tools_enabled (else ENTITLEMENT_REQUIRED). */
export const needsCapacityTools = (c: Capacity) => c.concurrent > 1 || c.bufferMinutes > 0;

/** The settings of the saved rules (the first active rule of the location), or the defaults. */
export function capacityFrom(rules: readonly AvailabilityRule[]): Capacity {
  const r = rules.find((x) => x.status !== 'inactive');
  if (!r) return { ...DEFAULT_CAPACITY, types: [...DEFAULT_CAPACITY.types] };
  return {
    slotMinutes: r.slot_duration_minutes,
    types: r.appointment_types?.length ? [...r.appointment_types] : [],
    bufferMinutes: r.buffer_minutes ?? 0,
    concurrent: r.max_concurrent_appointments,
  };
}

/** The week from the saved rules of a location (one period per day), or null when there are none. */
export function hoursFromRules(rules: readonly AvailabilityRule[]): DayHours[] | null {
  const active = rules.filter((r) => r.status !== 'inactive');
  if (!active.length) return null;
  return [0, 1, 2, 3, 4, 5, 6].map((day) => {
    const r = active.find((x) => x.day_of_week === day);
    return r ? { day, open: true, start: r.start_time, end: r.end_time } : { day, open: false, start: '08:00', end: '17:00' };
  });
}

/** The rule of one open day. */
export function ruleWrite(h: DayHours, c: Capacity, locationId: string): AvailabilityRuleWrite {
  return {
    location_id: locationId,
    day_of_week: h.day,
    start_time: h.start,
    end_time: h.end,
    slot_duration_minutes: c.slotMinutes,
    max_concurrent_appointments: c.concurrent,
    buffer_minutes: c.bufferMinutes,
    ...(c.types.length ? { appointment_types: [...c.types] } : {}),
  };
}

const sameRule = (r: AvailabilityRule, w: AvailabilityRuleWrite) =>
  r.status !== 'inactive' &&
  r.start_time === w.start_time &&
  r.end_time === w.end_time &&
  r.slot_duration_minutes === w.slot_duration_minutes &&
  r.max_concurrent_appointments === w.max_concurrent_appointments &&
  (r.buffer_minutes ?? 0) === (w.buffer_minutes ?? 0) &&
  [...(r.appointment_types ?? [])].sort().join() === [...(w.appointment_types ?? [])].sort().join();

export type RuleChange =
  | { kind: 'create'; body: AvailabilityRuleWrite }
  | { kind: 'update'; rule: AvailabilityRule; body: AvailabilityRuleWrite }
  | { kind: 'delete'; rule: AvailabilityRule };

/**
 * What saving the week changes: one rule per open day, reusing the location's rule of that day (a second save, or
 * rules made in the Workshop app, must not leave two rules a day). Creates and updates come first and deletes last,
 * so a refusal of the settings (ENTITLEMENT_REQUIRED on the first write) leaves the saved week as it was.
 */
export function planRules(
  hours: readonly DayHours[],
  c: Capacity,
  locationId: string,
  existing: readonly AvailabilityRule[],
): RuleChange[] {
  const mine = existing.filter((r) => r.location_id === locationId && r.status !== 'inactive');
  const used = new Set<string>();
  const writes: RuleChange[] = [];
  for (const h of openDays(hours)) {
    const body = ruleWrite(h, c, locationId);
    const same = mine.find((r) => r.day_of_week === h.day && !used.has(r.id));
    if (!same) writes.push({ kind: 'create', body });
    else {
      used.add(same.id);
      if (!sameRule(same, body)) writes.push({ kind: 'update', rule: same, body });
    }
  }
  const deletes: RuleChange[] = mine.filter((r) => !used.has(r.id)).map((rule) => ({ kind: 'delete', rule }));
  return [...writes, ...deletes];
}

// ---------------------------------------------------------------- steps 7 and 8 (PP4b)

/**
 * Publish requirements (Problem.requirements of PUBLISH_REQUIREMENTS_UNMET, backend profile-rules.ts
 * providerPublishUnmet) → the step that fixes each; null for those only CarPal support can fix. Unlike the PWA, which
 * has no brands step, 'supported_brand' goes to step 4.
 */
export const REQUIREMENT_STEP: Readonly<Record<string, WebStep | null>> = {
  provider_profile: 'business',
  active_location: 'location',
  service_category: 'services',
  supported_brand: 'brands',
  organization_active: null,
  profile_not_suspended: null,
};

/**
 * Completeness gaps (ProviderProfile.completeness_gaps, backend PROVIDER_COMPLETENESS) → the step that fills each;
 * null for those that come later from CarPal or from customers (a checked location, reviews, response time) or from
 * the catalog and the dashboard (certifications, appointment requests).
 */
export const GAP_STEP: Readonly<Record<string, WebStep | null>> = {
  business_info: 'business',
  location_verified: null,
  hours_set: 'hours',
  service_categories: 'services',
  portfolio_items: 'portfolio',
  reviews_received: null,
  response_rate: null,
  appointment_availability: null,
  certifications: null,
};

export interface ListedItem {
  key: string;
  step: WebStep | null;
  /** False: a key this version does not know (shown as a generic line). */
  known: boolean;
}

/** Keys with their steps, in step order; keys with no step after them, unknown keys last. */
function listed(keys: readonly string[], map: Readonly<Record<string, WebStep | null>>): ListedItem[] {
  const rank = (i: ListedItem) => (i.step ? stepIndex(i.step) : i.known ? 90 : 99);
  return [...new Set(keys)].map((key) => ({ key, step: map[key] ?? null, known: key in map })).sort((a, b) => rank(a) - rank(b));
}

export const unmetItems = (requirements: readonly string[]) => listed(requirements, REQUIREMENT_STEP);
export const gapItems = (gaps: readonly string[]) => listed(gaps, GAP_STEP);

/** The licence check this business already sent: the newest business_identity verification that is not expired. */
export function licenceCheck<V extends { verification_type: string; status: string; created_at: string }>(rows: readonly V[]): V | null {
  return (
    rows
      .filter((r) => r.verification_type === 'business_identity' && r.status !== 'expired')
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
  );
}
