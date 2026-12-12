// Renders UI inside the real client providers of the [locale] layout with a fake typed client, a seeded session
// and the bundled dictionary. Pair with the next/navigation and next/link doubles in the test file.
import type { OperationId, OperationResponse, PolicyKey } from '@carpal/api-contracts';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { AppProviders } from '@/components/shell/providers';
import { fallbackConfigForTests } from './fallback-config';
import type { Consent } from '@/lib/analytics/consent';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { OperationGate } from '@/lib/api/retry';
import type { SessionView } from '@/lib/api/session';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/locales';

export type Handlers = Partial<Record<OperationId, (args: Record<string, unknown>) => unknown>>;

/** `quiet`: operations answered but not listed in `calls` (the default policy.current reads of renderApp). */
export function fakeApi(handlers: Handlers = {}, quiet: readonly string[] = []) {
  const calls: { opId: string; args: Record<string, unknown> }[] = [];
  const api = vi.fn(async (opId: string, args: Record<string, unknown> = {}) => {
    if (!quiet.includes(opId)) calls.push({ opId, args });
    const h = handlers[opId as OperationId];
    if (!h) throw new ApiProblem(501, { code: 'NOT_IMPLEMENTED' });
    return h(args);
  });
  const client = {
    api,
    call: vi.fn(async (opId: string, args: Record<string, unknown>) => ({ data: await api(opId, args), status: 200, etag: null })),
    etags: new EtagCache(),
    gate: new OperationGate(),
  } as unknown as ApiClient;
  return { client, calls, api };
}

export const signedIn = (name = 'Sara M.', intents: SessionView['pending_intents'] = []): SessionView => ({
  signed_in: true,
  user: { id: 'u1', display_name: name, acr: 'aal1', auth_time: 0 },
  locale: 'fa',
  pending_intents: intents,
});

/** A policy text in force, version '2026-10' (tests that check another version give their own handler). */
export const policyText: NonNullable<Handlers['policy.current']> = (args) => {
  const key = (args as { path: { policy_key: string } }).path.policy_key;
  return {
    policy_key: key as PolicyKey,
    policy_version: '2026-10',
    title: { text: `Policy ${key}`, locale: 'en' },
    body: {
      text: `# Policy ${key}

The ${key} text in force.`,
      locale: 'en',
    },
    change_summary: null,
    effective_at: '2026-10-01T00:00:00Z',
    requires_reconsent: false,
    reconsent_mode: 'notice',
    reconsent_action: null,
    upcoming: null,
  } satisfies OperationResponse<'policy.current'> as never;
};

export const guest: SessionView = { signed_in: false, user: null, locale: null, pending_intents: [] };

export function renderApp(
  ui: ReactNode,
  o: {
    locale?: Locale;
    session?: SessionView;
    handlers?: Handlers;
    consent?: Consent | null;
    flags?: Record<string, boolean>;
    taxonomyVersion?: string;
    /** config.client auth.phone_signin_available (PB-11); true by default so the phone flows stay testable. */
    phoneSignin?: boolean;
    /** CARPAL_PWA_WORKSHOP_SIGNUP (T1.08); absent = open, as in development. */
    workshopSignup?: boolean;
    /** CARPAL_PWA_VAPID_PUBLIC_KEY; absent = none (web push controls hidden). */
    vapidPublicKey?: string;
  } = {},
) {
  const locale = o.locale ?? 'fa';
  // policy.current answers for every text by default (PB-01/PB-02: grants and sign-up read the version in force);
  // a test's own handler wins.
  const api = fakeApi({ 'policy.current': policyText, ...o.handlers }, o.handlers?.['policy.current'] ? [] : ['policy.current']);
  const config = fallbackConfigForTests(locale);
  const utils = render(
    <AppProviders
      locale={locale}
      resources={pickNamespaces(BUNDLED[locale], NAMESPACES)}
      config={{
        flags: o.flags ?? {},
        region: config.region,
        taxonomyVersion: o.taxonomyVersion ?? 't1',
        i18nVersion: 'bundled',
        source: 'live',
        phoneSigninAvailable: o.phoneSignin ?? true,
        ...(o.workshopSignup === undefined && o.vapidPublicKey === undefined
          ? {}
          : {
              pwa: {
                vapidPublicKey: o.vapidPublicKey ?? null,
                portalUrl: 'https://web.carpals.ir',
                supportEmail: 'support@carpals.ir',
                regionTimeZone: 'Asia/Tehran',
                ...(o.workshopSignup === undefined ? {} : { workshopSignup: o.workshopSignup }),
              },
            }),
      }}
      timeZone="UTC"
      themeChoice="light"
      theme="light"
      consent={o.consent === undefined ? { analytics: false } : o.consent}
      session={o.session ?? guest}
      sessionConfirmed
      apiClient={api.client}
    >
      {ui}
    </AppProviders>,
  );
  return { ...utils, api };
}
