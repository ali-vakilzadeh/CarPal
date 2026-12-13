// Pure parts of the profile editor (provider plan PP7; Docs/90 P-PROF-01..05): its tabs, where a completeness gap or an
// unmet publish requirement leads, and the certification form (CertificationWrite, Docs/40 §8.2).
import type { Certification, CertificationWrite, VerificationStatus } from '@carpal/api-contracts';
import type { WebStep } from '@/features/onboarding';
import type { MessageKey } from '@/lib/i18n/keys';

/** P-PROF-01 business, -02 location, -03 services, -04 brands, the past-job photos, certifications, -05 preview. */
export const PROFILE_TABS = ['business', 'location', 'services', 'brands', 'photos', 'certifications', 'preview'] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
export const isProfileTab = (v: unknown): v is ProfileTab => typeof v === 'string' && (PROFILE_TABS as readonly string[]).includes(v);

/**
 * Where a set-up step's fix lives once the business exists: a tab of this page, or the calendar's hours tab (P-CAL-02,
 * PP6), or nowhere here (the business check is not part of PP7: NX-02).
 */
export type StepTarget = { tab: ProfileTab } | { calendar: 'hours' } | null;
export function targetOfStep(step: WebStep): StepTarget {
  switch (step) {
    case 'business':
    case 'location':
    case 'services':
    case 'brands':
      return { tab: step };
    case 'portfolio':
      return { tab: 'photos' };
    case 'hours':
      return { calendar: 'hours' };
    default:
      return null;
  }
}

export const CERT_TYPES = ['manufacturer', 'industry', 'trade_license', 'ev_high_voltage', 'safety', 'other'] as const;
export type CertType = (typeof CERT_TYPES)[number];
export const CERT_TEXT_MAX = 160;
export const CERT_NUMBER_MAX = 80;

export interface CertForm {
  type: CertType;
  name: string;
  issuer: string;
  number: string;
  /** yyyy-mm-dd or empty. */
  issued: string;
  expires: string;
}

export const EMPTY_CERT: CertForm = { type: 'industry', name: '', issuer: '', number: '', issued: '', expires: '' };

export type CertField = 'name' | 'issuer' | 'number' | 'issued' | 'expires';
export type CertErrors = Partial<Record<CertField, MessageKey>>;

const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const LINE = /^[^\r\n]*$/;

/** The body of provider.certification_create, or what the owner must fix first (the same rules the server checks). */
export function certWrite(form: CertForm, today: string, documentId: string | null): { body: CertificationWrite } | { errors: CertErrors } {
  const name = form.name.trim();
  const issuer = form.issuer.trim();
  const number = form.number.trim();
  const errors: CertErrors = {};
  if (name.length < 2 || name.length > CERT_TEXT_MAX || !LINE.test(name)) errors.name = 'web.profile.cert.nameRequired';
  if (issuer.length < 2 || issuer.length > CERT_TEXT_MAX || !LINE.test(issuer)) errors.issuer = 'web.profile.cert.issuerRequired';
  if (number.length > CERT_NUMBER_MAX || !LINE.test(number)) errors.number = 'web.profile.cert.numberTooLong';
  if (form.issued && !ISO_DATE.test(form.issued)) errors.issued = 'web.profile.cert.dateInvalid';
  else if (form.issued > today) errors.issued = 'web.profile.cert.issuedFuture';
  if (form.expires && !ISO_DATE.test(form.expires)) errors.expires = 'web.profile.cert.dateInvalid';
  else if (form.issued && form.expires && form.expires <= form.issued) errors.expires = 'web.profile.cert.expiresOrder';
  if (Object.keys(errors).length) return { errors };
  return {
    body: {
      certification_type: form.type,
      name,
      issuer,
      ...(number ? { credential_number: number } : {}),
      ...(form.issued ? { issued_at: form.issued } : {}),
      ...(form.expires ? { expires_at: form.expires } : {}),
      ...(documentId ? { document_media_asset_id: documentId } : {}),
    },
  };
}

/** The server's field errors (pointer → field) in the form's words. */
export function certErrorsOf(pointers: readonly string[]): CertErrors {
  const at = (p: string) => pointers.some((x) => x === p || x.startsWith(`${p}/`));
  return {
    ...(at('/name') ? { name: 'web.profile.cert.nameRequired' as const } : {}),
    ...(at('/issuer') ? { issuer: 'web.profile.cert.issuerRequired' as const } : {}),
    ...(at('/credential_number') ? { number: 'web.profile.cert.numberTooLong' as const } : {}),
    ...(at('/issued_at') ? { issued: 'web.profile.cert.issuedFuture' as const } : {}),
    ...(at('/expires_at') ? { expires: 'web.profile.cert.expiresOrder' as const } : {}),
  };
}

/** The badge of a certification: its review status as the server returns it, or "expired" once past its date. */
export function certBadge(c: Pick<Certification, 'status' | 'verification_status'>): {
  key: VerificationStatus | 'expired';
  tone: 'success' | 'signal' | 'danger' | 'neutral';
} {
  if (c.status === 'expired') return { key: 'expired', tone: 'neutral' };
  switch (c.verification_status) {
    case 'verified':
      return { key: 'verified', tone: 'success' };
    case 'rejected':
    case 'suspended':
      return { key: c.verification_status, tone: 'danger' };
    case 'expired':
      return { key: 'expired', tone: 'neutral' };
    default:
      return { key: c.verification_status, tone: 'signal' };
  }
}
