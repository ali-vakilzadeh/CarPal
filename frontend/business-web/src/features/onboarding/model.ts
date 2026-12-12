// Rules of the business set-up in the Web UI (provider plan PP3, Docs/11 Ch.2 P-ONB-01..08) without React: the eight
// steps, where a returning owner resumes, which business is being set up, and the profile to write. Adapted from
// pwa/src/features/provider/onboarding-model.ts: both apps save the same onboarding row (flow_type 'provider', one
// per user), and the step keys mean the same in both where they exist ('business', 'location', 'services', 'hours'),
// so an owner can start in one app and go on in the other. Neither app trusts a saved step past missing data.
import type { ContactChannel, PriceTier, ProviderProfile, ProviderProfileWrite, ProviderType, ServiceMode } from '@carpal/api-contracts';
import type { Business } from '@/features/shell';

/** The eight steps of P-ONB-01..08; the keys are what onboarding.update saves as current_step. */
export const WEB_STEPS = ['business', 'location', 'services', 'brands', 'portfolio', 'hours', 'verification', 'preview'] as const;
export type WebStep = (typeof WEB_STEPS)[number];

/** The steps this version builds; the others show where to finish meanwhile (PP3b and later stages). */
export const BUILT_STEPS: readonly WebStep[] = ['business', 'location'];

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
    service_modes: existing && existing.provider_type === c.type ? existing.service_modes : serviceModesFor(c.type),
    price_tier: c.priceTier,
    warranty_offered: existing?.warranty_offered ?? false,
    contact_channels: channels,
  };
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
