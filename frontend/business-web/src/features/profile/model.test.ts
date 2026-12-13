import { describe, expect, it } from 'vitest';
import { EMPTY_CERT, certBadge, certErrorsOf, certWrite, isProfileTab, targetOfStep } from './model';

const TODAY = '2026-12-13';

describe('profile tabs and step targets (PP7)', () => {
  it('knows its tabs', () => {
    expect(isProfileTab('certifications')).toBe(true);
    expect(isProfileTab('hours')).toBe(false);
    expect(isProfileTab(null)).toBe(false);
  });

  it('leads a set-up step to its tab, hours to the calendar, the business check nowhere', () => {
    expect(targetOfStep('business')).toEqual({ tab: 'business' });
    expect(targetOfStep('brands')).toEqual({ tab: 'brands' });
    expect(targetOfStep('portfolio')).toEqual({ tab: 'photos' });
    expect(targetOfStep('hours')).toEqual({ calendar: 'hours' });
    expect(targetOfStep('verification')).toBeNull();
    expect(targetOfStep('preview')).toBeNull();
  });
});

describe('certWrite', () => {
  const form = { ...EMPTY_CERT, name: '  Suspension systems course ', issuer: 'Iran Khodro Academy' };

  it('builds the body with only the filled optional fields', () => {
    expect(certWrite(form, TODAY, null)).toEqual({
      body: { certification_type: 'industry', name: 'Suspension systems course', issuer: 'Iran Khodro Academy' },
    });
    const full = certWrite({ ...form, type: 'manufacturer', number: ' A-12 ', issued: '2025-03-01', expires: '2028-03-01' }, TODAY, 'doc');
    expect(full).toEqual({
      body: {
        certification_type: 'manufacturer',
        name: 'Suspension systems course',
        issuer: 'Iran Khodro Academy',
        credential_number: 'A-12',
        issued_at: '2025-03-01',
        expires_at: '2028-03-01',
        document_media_asset_id: 'doc',
      },
    });
  });

  it('asks for a name and an issuer', () => {
    expect(certWrite(EMPTY_CERT, TODAY, null)).toEqual({
      errors: { name: 'web.profile.cert.nameRequired', issuer: 'web.profile.cert.issuerRequired' },
    });
    expect(certWrite({ ...form, name: 'two\nlines' }, TODAY, null)).toMatchObject({ errors: { name: 'web.profile.cert.nameRequired' } });
    expect(certWrite({ ...form, number: 'x'.repeat(81) }, TODAY, null)).toMatchObject({
      errors: { number: 'web.profile.cert.numberTooLong' },
    });
  });

  it('checks the dates as the server does', () => {
    expect(certWrite({ ...form, issued: '2026-12-14' }, TODAY, null)).toMatchObject({
      errors: { issued: 'web.profile.cert.issuedFuture' },
    });
    expect(certWrite({ ...form, issued: TODAY }, TODAY, null)).toHaveProperty('body');
    expect(certWrite({ ...form, issued: '2025-01-01', expires: '2025-01-01' }, TODAY, null)).toMatchObject({
      errors: { expires: 'web.profile.cert.expiresOrder' },
    });
    expect(certWrite({ ...form, expires: '2020-01-01' }, TODAY, null)).toHaveProperty('body');
    expect(certWrite({ ...form, issued: '2025-13-01' }, TODAY, null)).toMatchObject({ errors: { issued: 'web.profile.cert.dateInvalid' } });
  });

  it('maps the server field errors', () => {
    expect(certErrorsOf(['/issued_at', '/expires_at'])).toEqual({
      issued: 'web.profile.cert.issuedFuture',
      expires: 'web.profile.cert.expiresOrder',
    });
    expect(certErrorsOf(['/scope_node_ids/0'])).toEqual({});
  });
});

describe('certBadge', () => {
  it('shows the review status the server returns, expired first', () => {
    expect(certBadge({ status: 'active', verification_status: 'pending' })).toEqual({ key: 'pending', tone: 'signal' });
    expect(certBadge({ status: 'active', verification_status: 'unverified' })).toEqual({ key: 'unverified', tone: 'signal' });
    expect(certBadge({ status: 'active', verification_status: 'verified' })).toEqual({ key: 'verified', tone: 'success' });
    expect(certBadge({ status: 'active', verification_status: 'rejected' })).toEqual({ key: 'rejected', tone: 'danger' });
    expect(certBadge({ status: 'expired', verification_status: 'verified' })).toEqual({ key: 'expired', tone: 'neutral' });
  });
});
