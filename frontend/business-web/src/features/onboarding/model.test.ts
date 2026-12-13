import type { AvailabilityRule, Capability, Coverage, ProviderProfile } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import type { Business } from '@/features/shell/model';
import {
  COVERAGE_BATCH,
  DEFAULT_CAPACITY,
  chunks,
  gapItems,
  licenceCheck,
  unmetItems,
  coverageProblems,
  coverageWrites,
  matchName,
  offeredRows,
  pendingRows,
  repairWrites,
  badDays,
  capacityFrom,
  hoursFromRules,
  hoursFromSpec,
  hoursSpec,
  jobDateOk,
  needsCapacityTools,
  pairPhotos,
  planRules,
  presetHours,
  todayIso,
  weekOrder,
  dataStep,
  pickDraft,
  preferredOf,
  profileWithModes,
  profileWrite,
  regionCountry,
  resumeStep,
  sameModes,
  serviceModesWith,
  stepHref,
  type ProfileChoices,
} from './model';
import { fillAddress, withAccess } from './location-step';

const facts = (o: Partial<Parameters<typeof dataStep>[0]> = {}) => ({ hasProfile: true, locations: 1, categories: 1, brands: 1, ...o });

const profile = (o: Partial<ProviderProfile> = {}): ProviderProfile =>
  ({
    id: 'p',
    created_at: '',
    updated_at: '',
    version: 3,
    organization_id: 'o',
    provider_type: 'garage',
    service_modes: ['in_shop', 'pickup_dropoff'],
    price_tier: 'budget',
    warranty_offered: true,
    warranty_policy_translations: { fa: 'شش ماه' },
    years_in_business: 12,
    amenity_node_ids: ['a1'],
    description_translations: { fa: 'قدیمی', en: 'Old' },
    languages_spoken: ['fa'],
    contact_channels: [
      { type: 'phone', value: '+989120000000', preferred: false },
      { type: 'website', value: 'https://shop.example', preferred: true },
    ],
    measured_response_time_minutes: null,
    appointment_capacity_enabled: false,
    profile_completeness: 40,
    activity_status: 'active',
    public_status: 'draft',
    completeness_gaps: [],
    ...o,
  }) as ProviderProfile;

const choices = (o: Partial<ProfileChoices> = {}): ProfileChoices => ({
  type: 'garage',
  phone: '+989121111111',
  email: 'shop@example.com',
  preferred: 'phone',
  description: { fa: 'جدید', en: '' },
  languages: ['fa', 'en'],
  priceTier: 'mid_range',
  ...o,
});

const biz = (orgId: string, o: Partial<Business> = {}): Business => ({
  orgId,
  name: orgId,
  role: 'provider_owner',
  orgStatus: 'draft',
  verification: 'unverified',
  ...o,
});

describe('where an owner resumes (P-ONB-01..08)', () => {
  it('stops at the first step whose data is missing', () => {
    expect(dataStep(facts({ hasProfile: false, locations: 0 }))).toBe('business');
    expect(dataStep(facts({ locations: 0 }))).toBe('location');
    expect(dataStep(facts({ categories: 0 }))).toBe('services');
    expect(dataStep(facts({ brands: 0 }))).toBe('brands');
    expect(dataStep(facts())).toBe('preview');
  });

  it('takes the asked step, then the saved one, never past missing data; a new business starts at step 1', () => {
    expect(resumeStep('location', 'business', facts({ categories: 0 }))).toBe('location');
    expect(resumeStep(null, 'location', facts({ categories: 0 }))).toBe('location');
    expect(resumeStep('hours', null, facts({ locations: 0 }))).toBe('location');
    expect(resumeStep('nonsense', 'also-nonsense', facts({ categories: 0 }))).toBe('services');
    expect(resumeStep('location', 'location', null)).toBe('business');
  });

  it('sets up the active draft the user owns, else the first one, never a published or staff business', () => {
    const list = [biz('live', { orgStatus: 'active' }), biz('d1'), biz('d2'), biz('staff', { role: 'provider_staff' })];
    expect(pickDraft(list, 'd2')?.orgId).toBe('d2');
    expect(pickDraft(list, 'live')?.orgId).toBe('d1');
    expect(pickDraft([biz('live', { orgStatus: 'active' }), biz('staff', { role: 'provider_staff' })], null)).toBeNull();
  });
});

describe('the profile step 1 writes', () => {
  it('keeps every field the step does not edit (profile_put replaces the profile)', () => {
    const w = profileWrite(profile(), choices());
    expect(w).toMatchObject({
      years_in_business: 12,
      amenity_node_ids: ['a1'],
      warranty_offered: true,
      warranty_policy_translations: { fa: 'شش ماه' },
      service_modes: ['in_shop', 'pickup_dropoff'],
      price_tier: 'mid_range',
      languages_spoken: ['fa', 'en'],
    });
  });

  it('merges the descriptions per language and drops an emptied one', () => {
    expect(profileWrite(profile(), choices()).description_translations).toEqual({ fa: 'جدید' });
    expect(profileWrite(null, choices({ description: { fa: ' ', en: ' ' } })).description_translations).toBeUndefined();
  });

  it('writes phone first, WhatsApp and e-mail when chosen, and keeps other channels unpreferred', () => {
    const w = profileWrite(profile(), choices({ preferred: 'whatsapp' }));
    expect(w.contact_channels).toEqual([
      { type: 'phone', value: '+989121111111', preferred: false },
      { type: 'whatsapp', value: '+989121111111', preferred: true },
      { type: 'email', value: 'shop@example.com', preferred: false },
      { type: 'website', value: 'https://shop.example', preferred: false },
    ]);
    expect(preferredOf(profile({ contact_channels: w.contact_channels }))).toBe('whatsapp');
    expect(preferredOf(null)).toBe('phone');
  });

  it('a new profile gets the modes of its type; a changed type resets them but keeps pick-up and travelling', () => {
    expect(profileWrite(null, choices({ type: 'mobile_mechanic' })).service_modes).toEqual(['mobile']);
    expect(profileWrite(profile(), choices({ type: 'body_shop' })).service_modes).toEqual(['in_shop', 'pickup_dropoff']);
    expect(profileWrite(profile({ service_modes: ['in_shop'] }), choices({ type: 'body_shop' })).service_modes).toEqual(['in_shop']);
    // Travelling was the old type's base, not a choice: it does not follow the shop to a new type.
    expect(
      profileWrite(profile({ provider_type: 'mobile_mechanic', service_modes: ['mobile'] }), choices({ type: 'body_shop' })).service_modes,
    ).toEqual(['in_shop']);
    expect(profileWrite(null, choices()).warranty_offered).toBe(false);
  });
});

describe('step 2', () => {
  it('adds and removes going to the customer and pick-up, never leaving no mode', () => {
    expect(serviceModesWith(['in_shop'], { mobile: true, pickup: true })).toEqual(['in_shop', 'mobile', 'pickup_dropoff']);
    expect(serviceModesWith(['mobile', 'pickup_dropoff'], { mobile: false, pickup: false })).toEqual(['in_shop']);
    expect(sameModes(['in_shop', 'mobile'], ['mobile', 'in_shop'])).toBe(true);
    expect(sameModes(['in_shop'], ['in_shop', 'mobile'])).toBe(false);
  });

  it('writes the profile again with only the modes changed', () => {
    const w = profileWithModes(profile(), ['mobile']);
    expect(w.service_modes).toEqual(['mobile']);
    expect(w).toMatchObject({ provider_type: 'garage', years_in_business: 12, price_tier: 'budget', warranty_offered: true });
    expect(w).not.toHaveProperty('version');
    expect(w).not.toHaveProperty('response_time_target');
  });

  it('fills only empty address fields from the pin', () => {
    const a = { line1: 'خیابان آزادی', city: '', region: '', postal: '', country: 'IR' };
    const c = { label: '', point: { lat: 0, lng: 0 }, address_line_1: 'other', city: 'تهران', country: 'IR', postal_code: '123' };
    expect(fillAddress(a, c as never)).toEqual({ line1: 'خیابان آزادی', city: 'تهران', region: '', postal: '123', country: 'IR' });
  });

  it('keeps directions in the other language and drops an emptied one', () => {
    expect(withAccess({ en: 'Side door' }, 'fa', ' در کناری ')).toEqual({ en: 'Side door', fa: 'در کناری' });
    expect(withAccess({ en: 'Side door', fa: 'x' }, 'fa', '')).toEqual({ en: 'Side door' });
  });

  it('knows the country of the region and the address of a step', () => {
    expect(regionCountry('ir-pilot')).toBe('IR');
    expect(stepHref('fa', 'location')).toBe('/fa/provider/start?step=location');
  });
});

const LOC = '0193a5b0-0000-7000-8000-000000000001';
const rule = (id: string, day: number, over: Partial<AvailabilityRule> = {}): AvailabilityRule =>
  ({
    id,
    version: 1,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    location_id: LOC,
    day_of_week: day,
    start_time: '08:00',
    end_time: '17:00',
    slot_duration_minutes: 60,
    appointment_types: ['diagnosis', 'repair', 'inspection'],
    max_concurrent_appointments: 1,
    buffer_minutes: 0,
    status: 'active',
    ...over,
  }) as AvailabilityRule;

describe('steps 3 and 4: what you repair and brands (PP3b)', () => {
  const cap = (o: Partial<Capability>): Capability =>
    ({ id: 'c', service_system_node_id: 'sys', status: 'active', source: 'self_declared', ...o }) as Capability;
  const cov = (o: Partial<Coverage>): Coverage => ({ id: 'v', brand_node_id: 'b1', status: 'active', ...o }) as Coverage;

  it('shows active rows as offered and keeps AI suggestions apart until approved', () => {
    const rows = [cap({ id: 'a' }), cap({ id: 'p', status: 'pending_provider_approval' }), cap({ id: 'r', status: 'rejected' })];
    expect(offeredRows(rows).map((r) => r.id)).toEqual(['a']);
    expect(pendingRows(rows).map((r) => r.id)).toEqual(['p']);
  });

  it('writes a public category per new system and a self-declared capability per system and task', () => {
    const w = repairWrites([{ systemId: 's1', level: 'advanced', taskIds: ['t1', 't2'] }], [], []);
    expect(w.categories).toEqual([{ taxonomy_node_id: 's1', experience_level: 'advanced', visibility: 'public' }]);
    expect(w.capabilities).toEqual([
      { service_system_node_id: 's1', experience_level: 'advanced', public_visibility: true },
      { service_system_node_id: 's1', service_task_node_id: 't1', experience_level: 'advanced', public_visibility: true },
      { service_system_node_id: 's1', service_task_node_id: 't2', experience_level: 'advanced', public_visibility: true },
    ]);
    // No source, status or confidence is sent: the backend makes every one of these self-declared.
    for (const c of w.capabilities) expect(Object.keys(c)).not.toContain('source');
  });

  it('skips what is saved or waiting as a suggestion, but declares again what was rejected', () => {
    const w = repairWrites(
      [{ systemId: 's1', level: 'beginner', taskIds: ['t1', 't2', 't3'] }],
      [{ taxonomy_node_id: 's1', status: 'active' }],
      [
        cap({ service_system_node_id: 's1' }),
        cap({ service_system_node_id: 's1', service_task_node_id: 't1', status: 'pending_provider_approval' }),
        cap({ service_system_node_id: 's1', service_task_node_id: 't2', status: 'rejected' }),
        // A brand-specific capability is a different combination and does not block the general one.
        cap({ service_system_node_id: 's1', service_task_node_id: 't3', brand_node_id: 'b1' }),
      ],
    );
    expect(w.categories).toEqual([]);
    expect(w.capabilities.map((c) => c.service_task_node_id)).toEqual(['t2', 't3']);
  });

  it('writes standard coverage for the most specific new vehicles only, drops a series without its model and duplicates', () => {
    const w = coverageWrites(
      [
        { brand: 'b1' },
        { brand: 'b2' },
        { brand: 'b2' },
        { brand: 'b2', model: 'm1' },
        { brand: 'b2', model: 'm1', series: 's1' },
        { brand: 'b3', series: 'orphan' },
        { brand: 'b4' },
        { brand: 'b5' },
        { brand: 'b5', model: 'm5' },
      ],
      [cov({}), cov({ brand_node_id: 'b4', status: 'pending_provider_approval' })],
    );
    // b2 → m1 → s1 is written as the series only; b5 → m5 as the model only.
    expect(w).toEqual([
      { brand_node_id: 'b2', model_node_id: 'm1', series_node_id: 's1', coverage_level: 'standard' },
      { brand_node_id: 'b5', model_node_id: 'm5', coverage_level: 'standard' },
    ]);
  });

  it('treats a not_unique skip as saved and any other skip as a problem', () => {
    expect(
      coverageProblems([
        { index: 0, code: 'not_unique' },
        { index: 1, code: 'reference_not_found' },
      ]),
    ).toEqual([{ index: 1, code: 'reference_not_found' }]);
  });

  it('sends coverage in requests of at most 200 rows', () => {
    const parts = chunks(
      Array.from({ length: 450 }, (_, i) => i),
      COVERAGE_BATCH,
    );
    expect(parts.map((p) => p.length)).toEqual([200, 200, 50]);
    expect(chunks([], COVERAGE_BATCH)).toEqual([]);
  });

  it('finds brands ignoring case and Arabic letter forms', () => {
    expect(matchName('Peugeot', 'peu')).toBe(true);
    expect(matchName('کیا', 'كيا')).toBe(true);
    expect(matchName('BMW', '  ')).toBe(true);
    expect(matchName('BMW', 'audi')).toBe(false);
  });
});

describe('step 5: photos of past jobs (PP4.T1)', () => {
  it('pairs the n-th Before with the n-th After, a lone photo under its own key', () => {
    expect(pairPhotos(['b1', 'b2'], ['a1'])).toEqual([
      { media_asset_id: 'b1', role: 'before', pair_group_key: 'pair-1', display_order: 0 },
      { media_asset_id: 'a1', role: 'after', pair_group_key: 'pair-1', display_order: 1 },
      { media_asset_id: 'b2', role: 'before', pair_group_key: 'pair-2', display_order: 2 },
    ]);
  });

  it('allows no job date or a day up to today', () => {
    const today = todayIso(new Date(2026, 11, 12));
    expect(today).toBe('2026-12-12');
    expect(jobDateOk('', today)).toBe(true);
    expect(jobDateOk('2026-12-12', today)).toBe(true);
    expect(jobDateOk('2026-12-13', today)).toBe(false);
    expect(jobDateOk('12/01/2026', today)).toBe(false);
  });
});

describe('step 6: hours and appointments (PP4.T2)', () => {
  it('starts from the usual week: Saturday to Wednesday 8-17, Thursday 8-13, Friday closed', () => {
    const week = presetHours();
    expect(hoursSpec(week).weekly).toEqual([
      { day_of_week: 0, open: '08:00', close: '17:00' },
      { day_of_week: 1, open: '08:00', close: '17:00' },
      { day_of_week: 2, open: '08:00', close: '17:00' },
      { day_of_week: 3, open: '08:00', close: '17:00' },
      { day_of_week: 4, open: '08:00', close: '13:00' },
      { day_of_week: 6, open: '08:00', close: '17:00' },
    ]);
    expect(weekOrder('fa')[0]).toBe(6);
    expect(weekOrder('en')[0]).toBe(1);
  });

  it('flags open days whose close is not after the open', () => {
    const week = presetHours().map((h) => (h.day === 1 ? { ...h, end: '07:00' } : h.day === 5 ? { ...h, end: '01:00' } : h));
    expect(badDays(week)).toEqual([1]);
  });

  it('reads the saved week back from the location or the rules', () => {
    expect(hoursFromSpec(null)).toBeNull();
    expect(hoursFromSpec(hoursSpec(presetHours()))).toEqual(presetHours());
    expect(hoursFromRules([])).toBeNull();
    const week = hoursFromRules([rule('r1', 6), rule('r2', 0, { end_time: '12:00' })])!;
    expect(week.filter((h) => h.open)).toEqual([
      { day: 0, open: true, start: '08:00', end: '12:00' },
      { day: 6, open: true, start: '08:00', end: '17:00' },
    ]);
  });

  it('takes the settings of the saved rules, else one at a time without a buffer', () => {
    expect(capacityFrom([])).toEqual(DEFAULT_CAPACITY);
    expect(capacityFrom([rule('r1', 0, { buffer_minutes: 30, max_concurrent_appointments: 2 })])).toMatchObject({
      bufferMinutes: 30,
      concurrent: 2,
    });
    expect(needsCapacityTools(DEFAULT_CAPACITY)).toBe(false);
    expect(needsCapacityTools({ ...DEFAULT_CAPACITY, bufferMinutes: 30 })).toBe(true);
    expect(needsCapacityTools({ ...DEFAULT_CAPACITY, concurrent: 2 })).toBe(true);
  });

  it('creates one rule per open day the first time', () => {
    const plan = planRules(presetHours(), DEFAULT_CAPACITY, LOC, []);
    expect(plan.map((c) => c.kind)).toEqual(Array(6).fill('create'));
    expect(plan[0]).toMatchObject({
      body: { location_id: LOC, day_of_week: 0, slot_duration_minutes: 60, max_concurrent_appointments: 1, buffer_minutes: 0 },
    });
  });

  it('saves again without a second rule a day: unchanged days stay, changed days update, closed days go last', () => {
    const saved = [0, 1, 2, 3, 4, 6].map((d) => rule(`r${d}`, d, d === 4 ? { end_time: '13:00' } : {}));
    expect(planRules(presetHours(), DEFAULT_CAPACITY, LOC, saved)).toEqual([]);
    const week = presetHours().map((h) => (h.day === 3 ? { ...h, open: false } : h.day === 1 ? { ...h, end: '16:00' } : h));
    const plan = planRules(week, DEFAULT_CAPACITY, LOC, [...saved, rule('other', 1, { location_id: 'x' })]);
    expect(plan.map((c) => [c.kind, c.kind === 'create' ? c.body.day_of_week : c.rule.id])).toEqual([
      ['update', 'r1'],
      ['delete', 'r3'],
    ]);
  });

  it('puts every write before any delete, so a refused setting changes nothing', () => {
    const saved = [rule('r5', 5), rule('r6', 6)];
    const plan = planRules(presetHours(), { ...DEFAULT_CAPACITY, bufferMinutes: 30 }, LOC, saved);
    const firstDelete = plan.findIndex((c) => c.kind === 'delete');
    expect(firstDelete).toBe(plan.length - 1);
    expect(plan[0]!.kind).not.toBe('delete');
    expect(new Set(plan.flatMap((c) => (c.kind === 'delete' ? [] : [c.body.buffer_minutes])))).toEqual(new Set([30]));
  });
});

describe('steps 7 and 8: licence and publish (PP4b)', () => {
  it('lists unmet publish requirements in step order, with brands fixed in step 4', () => {
    const items = unmetItems([
      'supported_brand',
      'organization_active',
      'mystery',
      'provider_profile',
      'service_category',
      'supported_brand',
    ]);
    expect(items.map((i) => [i.key, i.step, i.known])).toEqual([
      ['provider_profile', 'business', true],
      ['service_category', 'services', true],
      ['supported_brand', 'brands', true],
      ['organization_active', null, true],
      ['mystery', null, false],
    ]);
  });

  it('maps completeness gaps to the steps that fill them', () => {
    const items = gapItems(['certifications', 'portfolio_items', 'hours_set', 'business_info', 'location_verified']);
    expect(items.map((i) => [i.key, i.step])).toEqual([
      ['business_info', 'business'],
      ['portfolio_items', 'portfolio'],
      ['hours_set', 'hours'],
      ['certifications', null],
      ['location_verified', null],
    ]);
  });

  it('finds the newest business licence check that has not expired', () => {
    const v = (id: string, o: { verification_type?: string; status?: string; created_at: string }) => ({
      id,
      verification_type: 'business_identity',
      status: 'pending',
      ...o,
    });
    expect(licenceCheck([])).toBeNull();
    const rows = [
      v('old', { status: 'rejected', created_at: '2026-12-01T00:00:00Z' }),
      v('phone', { verification_type: 'phone', created_at: '2026-12-11T00:00:00Z' }),
      v('gone', { status: 'expired', created_at: '2026-12-10T00:00:00Z' }),
      v('new', { created_at: '2026-12-05T00:00:00Z' }),
    ];
    expect(licenceCheck(rows)?.id).toBe('new');
  });
});
