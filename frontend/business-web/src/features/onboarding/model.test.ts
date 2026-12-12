import type { ProviderProfile } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import type { Business } from '@/features/shell/model';
import {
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

  it('a new profile gets the modes of its type; a changed type resets them', () => {
    expect(profileWrite(null, choices({ type: 'mobile_mechanic' })).service_modes).toEqual(['mobile']);
    expect(profileWrite(profile(), choices({ type: 'body_shop' })).service_modes).toEqual(['in_shop']);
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
