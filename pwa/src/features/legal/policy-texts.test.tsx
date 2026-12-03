// PWA PB-01/PB-02 (DOM): the policy text in force is rendered as text (a backend body with HTML creates no elements),
// consents name the version of their own text and drop it on 409 POLICY_VERSION_OUTDATED, Settings confirms a consent
// whose text changed, and the re-consent prompt (Me.policy_reconsent): blocking accept, consent withdraw, fail open.
import type { ConsentRecord, PolicyReconsent } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { policyText, renderApp, signedIn, type Handlers } from '../../../tests/support/render-app';
import { SettingsScreen } from '@/features/settings';
import { ApiProblem } from '@/lib/api/problem';
import { PolicyTextBody } from './legal-dialog';
import { ReconsentPrompt } from './reconsent-prompt';

vi.mock('next/navigation', () => import('../../../tests/support/next-navigation'));
vi.mock('next/link', () => import('../../../tests/support/next-link'));

const ID = (n: number) => `0195f3b1-6a2b-7c3d-8e4f-${String(n).padStart(12, '0')}`;

/** policy.current with a version per key ("<key>-v1"); `body` replaces the Markdown of every text. */
const texts =
  (body?: string): NonNullable<Handlers['policy.current']> =>
  (args) => {
    const base = policyText(args) as unknown as { policy_key: string; body: { text: string; locale: string } };
    return { ...base, policy_version: `${base.policy_key}-v1`, ...(body ? { body: { text: body, locale: 'en' } } : {}) } as never;
  };

const consent = (o: Partial<ConsentRecord> = {}): ConsentRecord => ({
  id: ID(1),
  created_at: '2026-09-23T10:00:00Z',
  updated_at: '2026-09-23T10:00:00Z',
  version: 1,
  subject_type: 'user',
  subject_id: ID(99),
  consent_type: 'marketing',
  scope_entity_type: null,
  scope_entity_id: null,
  granted_to_type: 'platform',
  granted_to_id: null,
  granted_to_organization: null,
  policy_version: '1.0',
  policy_version_id: null,
  confirmed_policy_version: null,
  confirmed_at: null,
  reconsent_required: false,
  paused: false,
  granted: true,
  granted_at: '2026-09-23T10:00:00Z',
  withdrawn_at: null,
  expires_at: null,
  source: 'ui',
  ...o,
});

const reconsent = (o: Partial<PolicyReconsent>): PolicyReconsent => ({
  policy_key: 'terms',
  policy_version: 'terms-v1',
  effective_at: '2026-11-20T00:00:00Z',
  mode: 'blocking',
  consent_ids: [],
  paused: false,
  ...o,
});

describe('policy text in force', () => {
  it('renders a backend body as text: HTML in it creates no elements', async () => {
    const body = '# Terms\n\nHello <script>window.__pwned = 1</script> and <img src=x onerror="window.__pwned = 2"> there.';
    const { container } = renderApp(<PolicyTextBody policyKey="terms" />, {
      locale: 'en',
      handlers: { 'policy.current': texts(body) },
    });
    expect(await screen.findByText(/Version terms-v1/)).toBeInTheDocument();
    expect(container.querySelector('script, img, [onerror]')).toBeNull();
    expect(container.textContent).toContain('<script>');
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
  });
});

describe('consents name their own text (PB-02)', () => {
  it('grants with the version of the consent type’s text and reads it again after a 409', async () => {
    let refuse = true;
    const { api } = renderApp(<SettingsScreen section="privacy" appVersion="0.1.0" />, {
      locale: 'en',
      session: signedIn(),
      handlers: {
        'policy.current': texts(),
        'consents.list': () => ({ items: [], next_cursor: null }),
        'consents.grant': (a) => {
          if (refuse) {
            refuse = false;
            throw new ApiProblem(409, { code: 'POLICY_VERSION_OUTDATED' });
          }
          return consent({ id: ID(2), policy_version: (a.body as { policy_version: string }).policy_version });
        },
        'me.preferences_get': () => ({}),
        'me.preferences_update': (a) => a.body,
      },
    });
    fireEvent.click(await screen.findByRole('switch', { name: 'News and offers' }));
    expect(await screen.findByText('This text changed a moment ago. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'News and offers' }));
    await waitFor(() => expect(api.calls.some((c) => c.opId === 'me.preferences_update')).toBe(true));
    const grants = api.calls.filter((c) => c.opId === 'consents.grant').map((c) => c.args);
    expect(grants).toEqual([
      { body: { consent_type: 'marketing', policy_version: 'marketing-v1' } },
      { body: { consent_type: 'marketing', policy_version: 'marketing-v1' } },
    ]);
    // The cached version was dropped by the 409 and read again.
    expect(api.calls.filter((c) => c.opId === 'policy.current' && c.args.path)).toHaveLength(2);
  });

  it('Settings shows a consent whose text changed and confirms it under the text in force', async () => {
    const { api } = renderApp(<SettingsScreen section="privacy" appVersion="0.1.0" />, {
      locale: 'en',
      session: signedIn(),
      handlers: {
        'policy.current': texts(),
        'consents.list': () => ({
          items: [consent({ reconsent_required: true, paused: true, confirmed_policy_version: '0.9' })],
          next_cursor: null,
        }),
        'policy.accept': () => ({ acceptance: {}, policy_reconsent: [] }),
      },
    });
    const row = within(await screen.findByTestId('consent-marketing'));
    expect(row.getByText(/Paused: the text of this consent changed/)).toBeInTheDocument();
    expect(row.getByText(/policy 0\.9/)).toBeInTheDocument();
    fireEvent.click(row.getByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.opId === 'policy.accept')?.args).toEqual({
        body: { policy_key: 'marketing', policy_version: 'marketing-v1' },
      }),
    );
  });
});

describe('re-consent prompt (Me.policy_reconsent)', () => {
  it('a blocking text stays until accepted; the answer replaces the list', async () => {
    const { api } = renderApp(<ReconsentPrompt />, {
      locale: 'en',
      session: signedIn(),
      handlers: {
        'policy.current': texts(),
        'me.get': () => ({ id: 'u1', policy_reconsent: [reconsent({})] }),
        'policy.accept': () => ({ acceptance: {}, policy_reconsent: [] }),
      },
    });
    const dialog = within(await screen.findByTestId('reconsent'));
    expect(dialog.getByText('Please read and accept the updated texts to keep using CarPal.')).toBeInTheDocument();
    expect(await dialog.findByText(/The terms text in force/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('reconsent')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(screen.queryByTestId('reconsent')).toBeNull());
    expect(api.calls.find((c) => c.opId === 'policy.accept')?.args).toEqual({
      body: { policy_key: 'terms', policy_version: 'terms-v1' },
    });
  });

  it('a consent text: Withdraw withdraws the listed consents; a paused one says so', async () => {
    let list = [
      reconsent({ policy_key: 'marketing', policy_version: 'marketing-v1', mode: 'consent', consent_ids: [ID(1)], paused: true }),
    ];
    const { api } = renderApp(<ReconsentPrompt />, {
      locale: 'en',
      session: signedIn(),
      handlers: {
        'policy.current': texts(),
        'me.get': () => ({ id: 'u1', policy_reconsent: list }),
        'consents.withdraw': () => {
          list = [];
          return consent({ withdrawn_at: '2026-12-01T00:00:00Z' });
        },
      },
    });
    expect(await screen.findByText('Paused until you confirm it.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(screen.queryByTestId('reconsent')).toBeNull());
    expect(api.calls.filter((c) => c.opId === 'consents.withdraw').map((c) => c.args)).toEqual([{ path: { consent_id: ID(1) } }]);
  });

  it('fails open: nothing is shown when me.get cannot be read', async () => {
    const { api } = renderApp(<ReconsentPrompt />, { locale: 'en', session: signedIn() });
    await waitFor(() => expect(api.calls.some((c) => c.opId === 'me.get')).toBe(true));
    expect(screen.queryByTestId('reconsent')).toBeNull();
  });
});
