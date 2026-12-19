/**
 * Settings (PP12.T2, T3): the notification matrix of the person, the AI consent of the business with its text and the
 * confirmation of a newer one, and the plan with the trial, the limits and the request for another plan.
 */
import type { ConsentRecord, EntitlementValue, NotificationPreference, Plan, PolicyText, Subscription } from '@carpal/api-contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_BUSINESSES } from '@/features/shell/fixtures';
import type { ProviderRole } from '@/features/shell';
import { callsOf, pageOf, refuse, renderPortal, type Handlers } from '@/features/shell/testing';
import { ApiProblem } from '@/lib/api/problem';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { parsePolicy } from './policy-text';
import { SettingsPage } from './settings';

const goTo = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => ({ current: '' }));
vi.mock('@/lib/browser', async (real) => ({ ...(await real<typeof import('@/lib/browser')>()), goTo }));
// The push card reads who is signed in (PP13.T2).
vi.mock('@/lib/api/session', async (real) => ({
  ...(await real<typeof import('@/lib/api/session')>()),
  useSession: () => ({ data: { signed_in: true, user: { id: 'u' } } }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/settings',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query.current),
}));

const T = BUNDLED.en.web.settings;
const ORG = FIXTURE_BUSINESSES[0]!.orgId;
const open = (
  tab: string,
  handlers: Handlers,
  role: ProviderRole = 'provider_owner',
  smsAvailable = true,
  vapidKey: string | null = null,
) => {
  query.current = tab === 'notifications' ? '' : `t=${tab}`;
  return renderPortal(<SettingsPage smsAvailable={smsAvailable} vapidKey={vapidKey} />, { role, handlers });
};
const stepUp = (): never => {
  throw new ApiProblem(
    401,
    { code: 'STEP_UP_REQUIRED' },
    { wwwAuthenticate: 'DPoP error="insufficient_user_authentication", acr_values="aal2", max_age=600' },
  );
};

beforeEach(() => goTo.mockReset());

describe('Settings: notifications (PP12.T2)', () => {
  const pref = (channel: NotificationPreference['channel'], category: NotificationPreference['category'], enabled: boolean) =>
    ({ channel, category, enabled, frequency: 'immediate' }) as NotificationPreference;
  const PREFS = [pref('email', 'appointments', true), pref('in_app', 'appointments', true), pref('email', 'reviews', false)];
  const cell = (category: string, channel: string) => screen.findByRole('checkbox', { name: `${category}: ${channel}` });
  const show = (h: Handlers = {}, sms = true, phone: string | null = '2026-11-01T00:00:00Z') =>
    open(
      'notifications',
      { 'me.get': () => ({ id: 'u', phone_verified_at: phone }), 'notification_prefs.get': () => ({ items: PREFS }), ...h },
      'provider_staff',
      sms,
    );

  it('shows each choice and keeps the safety alerts on', async () => {
    show();
    expect(await cell('Appointments', 'Email')).toBeChecked();
    expect(await cell('Reviews and replies', 'Email')).not.toBeChecked();
    const safety = await cell('Safety and security alerts', 'In-app');
    expect(safety).toBeChecked();
    expect(safety).toBeDisabled();
    // A row without text messages says so to a screen reader instead of reading a dash.
    expect(within(screen.getByTestId('prefs-reviews')).getByText(T.notifications.noSms)).toHaveClass('sr-only');
  });

  it('saves one change with the whole list', async () => {
    const calls = show({ 'notification_prefs.put': (a) => a.body });
    fireEvent.click(await cell('Reviews and replies', 'Email'));
    await waitFor(() => expect(callsOf(calls, 'notification_prefs.put')).toHaveLength(1));
    const { items } = callsOf(calls, 'notification_prefs.put')[0]!.args.body as { items: NotificationPreference[] };
    expect(items).toHaveLength(3);
    expect(items.find((p) => p.category === 'reviews')!.enabled).toBe(true);
    expect(await cell('Reviews and replies', 'Email')).toBeChecked();
  });

  it('sends a second change after the first, with both in it, so the older list cannot win', async () => {
    const done: (() => void)[] = [];
    const calls = show({ 'notification_prefs.put': (a) => new Promise((r) => done.push(() => r(a.body))) });
    fireEvent.click(await cell('Reviews and replies', 'Email'));
    fireEvent.click(await cell('Appointments', 'Email'));
    await waitFor(() => expect(done).toHaveLength(1));
    await act(async () => done[0]!());
    await waitFor(() => expect(done).toHaveLength(2));
    await act(async () => done[1]!());
    const last = callsOf(calls, 'notification_prefs.put')[1]!.args.body as { items: NotificationPreference[] };
    expect(last.items.filter((p) => p.channel === 'email').map((p) => [p.category, p.enabled])).toEqual([
      ['appointments', false],
      ['reviews', true],
    ]);
    expect(await cell('Reviews and replies', 'Email')).toBeChecked();
    expect(await cell('Appointments', 'Email')).not.toBeChecked();
  });

  it('keeps a change when an older list is read back while it is being saved (PP12 audit)', async () => {
    const done: (() => void)[] = [];
    const calls = show({ 'notification_prefs.put': (a) => new Promise((r) => done.push(() => r(a.body))) });
    fireEvent.click(await cell('Reviews and replies', 'Email'));
    await waitFor(() => expect(done).toHaveLength(1));
    // The server still holds the old list: a refresh now reads it back while the first save is open.
    fireEvent.click(screen.getByRole('button', { name: BUNDLED.en.provider.replies.refresh }));
    await waitFor(() => expect(callsOf(calls, 'notification_prefs.get').length).toBeGreaterThan(1));
    fireEvent.click(await cell('Appointments', 'Email'));
    await act(async () => done[0]!());
    await waitFor(() => expect(done).toHaveLength(2));
    await act(async () => done[1]!());
    const last = callsOf(calls, 'notification_prefs.put')[1]!.args.body as { items: NotificationPreference[] };
    expect(last.items.filter((p) => p.channel === 'email').map((p) => [p.category, p.enabled])).toEqual([
      ['appointments', false],
      ['reviews', true],
    ]);
  });

  it('takes a refused change back and says why', async () => {
    show({ 'notification_prefs.put': refuse(403, 'CONSENT_REQUIRED') });
    fireEvent.click(await cell('Marketing', 'Email'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.notifications.marketing);
    expect(await cell('Marketing', 'Email')).not.toBeChecked();
  });

  it('asks for a verified phone before SMS', async () => {
    show({}, true, null);
    expect(await cell('Appointments', 'SMS')).toBeDisabled();
    expect(await screen.findByText(T.notifications.smsNeedsPhone)).toBeInTheDocument();
  });

  it('says that SMS is not available yet where it is off', async () => {
    show({}, false);
    expect(await cell('Appointments', 'SMS')).toBeDisabled();
    expect(screen.getByText(T.notifications.smsUnavailable)).toBeInTheDocument();
  });
});

describe('Settings: consents (PP12.T2)', () => {
  const policy = (version = '1.1'): PolicyText =>
    ({
      policy_key: 'provider_analytics_ai_use',
      policy_version: version,
      title: { text: 'AI analysis', locale: 'en' },
      body: { text: '## What we read\n\nYour **reviews** only.\n\n- no chats\n- <b>no files</b>', locale: 'en' },
      change_summary: { text: 'We added reviews.', locale: 'en' },
      effective_at: '2026-12-01T00:00:00Z',
      requires_reconsent: true,
      reconsent_mode: 'consent',
      reconsent_action: null,
      upcoming: null,
    }) as PolicyText;
  const consent = (o: Partial<ConsentRecord> = {}) =>
    ({
      id: 'c1',
      consent_type: 'provider_analytics_ai_use',
      policy_version: '1.0',
      confirmed_policy_version: null,
      confirmed_at: null,
      reconsent_required: false,
      paused: false,
      granted: true,
      granted_at: '2026-11-03T08:00:00Z',
      withdrawn_at: null,
      expires_at: null,
      ...o,
    }) as ConsentRecord;
  const show = (items: ConsentRecord[], h: Handlers = {}, role: ProviderRole = 'provider_owner') =>
    open('consents', { 'org.consents_list': () => pageOf(items), 'policy.current': () => policy(), ...h }, role);
  const button = (name: string) => screen.findByRole('button', { name });

  it('shows the text as text and agrees to exactly that version', async () => {
    const calls = show([], { 'org.consents_grant': () => consent({ policy_version: '1.1' }) });
    expect(await screen.findByText('<b>no files</b>')).toBeInTheDocument();
    expect(screen.getByText('reviews').tagName).toBe('STRONG');
    expect(screen.getByText(T.consents.state.none)).toBeInTheDocument();
    fireEvent.click(await button(T.consents.agree));
    await waitFor(() =>
      expect(callsOf(calls, 'org.consents_grant')[0]?.args).toMatchObject({
        path: { org_id: ORG },
        body: { consent_type: 'provider_analytics_ai_use', policy_version: '1.1' },
      }),
    );
    await waitFor(() => expect(callsOf(calls, 'org.consents_list').length).toBeGreaterThan(1));
  });

  it('asks to confirm a newer text and shows what changed', async () => {
    const calls = show([consent({ reconsent_required: true, paused: true })], { 'org.consents_confirm': () => consent() });
    expect(await screen.findByText(T.consents.state.paused)).toBeInTheDocument();
    expect(await screen.findByText('We added reviews.')).toBeInTheDocument();
    fireEvent.click(await button(T.consents.confirm));
    await waitFor(() =>
      expect(callsOf(calls, 'org.consents_confirm')[0]?.args).toMatchObject({
        path: { org_id: ORG, consent_id: 'c1' },
        body: { policy_version: '1.1' },
      }),
    );
  });

  it('shows the newer text again instead of agreeing to it unseen', async () => {
    let version = '1.1';
    const calls = show([], {
      'policy.current': () => policy(version),
      'org.consents_grant': () => {
        version = '1.2';
        return refuse(409, 'POLICY_VERSION_OUTDATED')();
      },
    });
    fireEvent.click(await button(T.consents.agree));
    expect(await screen.findByText(T.consents.outdated)).toBeInTheDocument();
    expect(await screen.findByText(/1\.2/)).toBeInTheDocument();
    expect(callsOf(calls, 'org.consents_grant')).toHaveLength(1);
  });

  it('withdraws after a question', async () => {
    const calls = show([consent()], { 'org.consents_withdraw': () => consent({ granted: false }) });
    fireEvent.click(await button(T.consents.withdraw));
    expect(callsOf(calls, 'org.consents_withdraw')).toHaveLength(0);
    expect(screen.getByText(T.consents.withdrawAsk)).toBeInTheDocument();
    fireEvent.click(await button(T.consents.withdrawYes));
    await waitFor(() => expect(callsOf(calls, 'org.consents_withdraw')[0]?.args.path).toEqual({ org_id: ORG, consent_id: 'c1' }));
  });

  it('goes to the second step when the server asks for it', async () => {
    show([], { 'org.consents_grant': stepUp });
    fireEvent.click(await button(T.consents.agree));
    await waitFor(() => expect(goTo).toHaveBeenCalledTimes(1));
    expect(String(goTo.mock.calls[0]![0])).toContain('step_up=aal2');
  });

  it('shows the state to a manager without the actions', async () => {
    show([consent()], {}, 'provider_manager');
    expect(await screen.findByText(T.consents.state.given)).toBeInTheDocument();
    expect(await screen.findByText(T.consents.ownerOnly)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T.consents.withdraw })).toBeNull();
  });

  it('treats a withdrawn consent as not given', async () => {
    show([consent({ withdrawn_at: '2026-11-04T00:00:00Z' })]);
    expect(await screen.findByText(T.consents.state.none)).toBeInTheDocument();
    expect(await button(T.consents.agree)).toBeEnabled();
  });

  it('offers no agreement while the text cannot be read', async () => {
    show([], { 'policy.current': refuse(500, 'INTERNAL') });
    expect(await screen.findByText(T.consents.textFailed)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T.consents.agree })).toBeNull();
  });
});

describe('the policy text', () => {
  it('reads headings, lists, paragraphs, bold and escapes, and keeps the rest literal', () => {
    expect(parsePolicy('# A\n\none\ntwo **x** \\*y **z\n\n1. p\n2. q')).toEqual([
      { kind: 'heading', inline: [{ text: 'A', strong: false }] },
      {
        kind: 'paragraph',
        inline: [
          { text: 'one two ', strong: false },
          { text: 'x', strong: true },
          { text: ' *y **z', strong: false },
        ],
      },
      { kind: 'list', ordered: true, items: [[{ text: 'p', strong: false }], [{ text: 'q', strong: false }]] },
    ]);
  });
});

describe('Settings: plan (PP12.T3)', () => {
  const ent = (pro: boolean): EntitlementValue[] => [
    { key: 'max_vehicles', value: 0 },
    { key: 'max_fleet_users', value: 0 },
    { key: 'max_inventory_items', value: 0 },
    { key: 'ai_tools_enabled', value: true },
    { key: 'appointment_capacity_tools_enabled', value: pro },
    { key: 'advanced_analytics_enabled', value: pro },
    { key: 'export_enabled', value: false },
  ];
  const plan = (key: 'provider_basic' | 'provider_pro'): Plan => {
    const pro = key === 'provider_pro';
    return {
      id: key,
      plan_key: key,
      audience: 'provider',
      name_i18n_key: `plans.${key}`,
      max_vehicles: 0,
      max_users: pro ? 20 : 5,
      trial_days: pro ? 30 : null,
      entitlements: ent(pro),
    };
  };
  const sub = (key: 'provider_basic' | 'provider_pro', o: Partial<Subscription> = {}) =>
    ({
      id: 's1',
      version: 1,
      plan: plan(key),
      status: 'active',
      billing_mode: 'manual',
      started_at: '2026-11-01T00:00:00Z',
      trial_ends_at: null,
      expires_at: null,
      effective_entitlements: plan(key).entitlements,
      usage: { active_vehicles: 0, users: 3, active_inventory_items: 0 },
      ...o,
    }) as Subscription;
  const show = (s: Subscription | null, h: Handlers = {}, role: ProviderRole = 'provider_owner') =>
    open(
      'plan',
      {
        'plans.list': () => pageOf([plan('provider_basic'), plan('provider_pro')]),
        'subscription.org_get': () => s ?? refuse(404, 'NOT_FOUND')(),
        ...h,
      },
      role,
    );
  const rowOf = async (name: string) => within((await screen.findByRole('rowheader', { name: new RegExp(`^${name}`) })).closest('tr')!);

  it('shows the plan, the team size and only the differences that matter to a provider', async () => {
    const calls = show(sub('provider_basic'));
    const mine = within(await screen.findByRole('region', { name: T.plan.current }));
    expect(await mine.findByText(T.plan.names.provider_basic)).toBeInTheDocument();
    expect(mine.getByText('3 of 5')).toBeInTheDocument();
    expect(mine.queryByText(T.plan.parts)).toBeNull();
    const analytics = await rowOf(T.plan.ent.advanced_analytics_enabled);
    expect(analytics.getAllByRole('cell').map((c) => c.textContent)).toEqual([T.plan.no, T.plan.no, T.plan.yes]);
    expect(screen.queryByRole('rowheader', { name: T.plan.ent.export_enabled })).toBeNull();
    expect(callsOf(calls, 'plans.list')[0]!.args.query).toEqual({ audience: 'provider' });
  });

  it('counts the days of a running trial', async () => {
    const end = new Date(Date.now() + 5 * 86_400_000 - 60_000).toISOString();
    show(sub('provider_pro', { status: 'trial', trial_ends_at: end }));
    expect(await screen.findByText(T.plan.status.trial)).toBeInTheDocument();
    expect(screen.getByText('5 days left')).toBeInTheDocument();
  });

  // The server answers only trial or active (subscription.org_get); a trial past its end stays 'trial' until the daily
  // job moves the business to the basic plan, so that gap is the one place an ended trial can be told.
  it('says a trial past its end has ended, without days left', async () => {
    show(sub('provider_pro', { status: 'trial', trial_ends_at: new Date(Date.now() - 3_600_000).toISOString() }));
    expect(await screen.findByText(T.plan.trialEndedTitle)).toBeInTheDocument();
    expect(screen.getByText(T.plan.trialEnded)).toBeInTheDocument();
    expect(screen.getByText(T.plan.status.trialEnded)).toBeInTheDocument();
    expect(screen.queryByText(/days? left/)).toBeNull();
    expect(screen.queryByText(/The trial ends on/)).toBeNull();
    expect(await screen.findByRole('button', { name: 'Request Provider Pro' })).toBeInTheDocument();
  });

  it('marks what CarPal set apart from the plan', async () => {
    const own = plan('provider_basic').entitlements.map((e) => (e.key === 'advanced_analytics_enabled' ? { ...e, value: true } : e));
    show(sub('provider_basic', { effective_entitlements: own }));
    const r = await rowOf(T.plan.ent.advanced_analytics_enabled);
    expect(r.getByText(T.plan.override)).toBeInTheDocument();
    expect(screen.getByText(T.plan.overrideNote)).toBeInTheDocument();
  });

  it('sends a request with a note and then says so', async () => {
    const calls = show(sub('provider_basic'), { 'subscription.change_request': () => ({ status: 'accepted' }) });
    fireEvent.change(await screen.findByLabelText(T.plan.note), { target: { value: ' Two branches ' } });
    expect(screen.queryByRole('button', { name: 'Request Provider Basic' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Request Provider Pro' }));
    expect(await screen.findByText(T.plan.sent)).toBeInTheDocument();
    expect(callsOf(calls, 'subscription.change_request')[0]!.args).toEqual({
      path: { org_id: ORG },
      body: { plan_key: 'provider_pro', note: 'Two branches' },
    });
    expect(screen.queryByRole('button', { name: 'Request Provider Pro' })).toBeNull();
  });

  it('says "Request sent" too when one is already open', async () => {
    show(sub('provider_basic'), { 'subscription.change_request': refuse(409, 'DUPLICATE') });
    fireEvent.click(await screen.findByRole('button', { name: 'Request Provider Pro' }));
    expect(await screen.findByText(T.plan.sent)).toBeInTheDocument();
  });

  it('lets the staff read the plan but not ask for another', async () => {
    show(sub('provider_basic'), {}, 'provider_staff');
    expect(await screen.findByText(T.plan.ownerOnly)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request Provider Pro' })).toBeNull();
  });

  it('says when there is no plan yet', async () => {
    show(null);
    expect(await screen.findByText(T.plan.none)).toBeInTheDocument();
  });
});

describe('Settings: web push on this computer (PP13.T2)', () => {
  const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
  const D = T.notifications.device;
  const PUSH_OFF = [{ channel: 'push', category: 'appointments', enabled: false, frequency: 'immediate' }] as NotificationPreference[];
  const ONE_ON = [{ channel: 'push', category: 'appointments', enabled: true, frequency: 'immediate' }] as NotificationPreference[];
  let prefs: NotificationPreference[];
  let existing: typeof sub | null;
  let permission: NotificationPermission;
  const requestPermission = vi.fn(async () => (permission = 'granted'));
  const sub = {
    endpoint: 'https://push.example/1',
    toJSON: () => ({ endpoint: 'https://push.example/1', keys: {} }),
    unsubscribe: vi.fn(),
  };
  const show = (h: Handlers = {}, vapidKey: string | null = KEY) =>
    open(
      'notifications',
      { 'me.get': () => ({ id: 'u', phone_verified_at: null }), 'notification_prefs.get': () => ({ items: prefs }), ...h },
      'provider_staff',
      true,
      vapidKey,
    );

  beforeEach(() => {
    permission = 'default';
    prefs = PUSH_OFF;
    existing = null;
    sub.unsubscribe.mockClear();
    requestPermission.mockClear();
    window.localStorage.clear();
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('PushManager', function PushManager() {});
    vi.stubGlobal(
      'Notification',
      // A getter, so the page reads the permission of the moment (Object.assign would copy its first value).
      Object.defineProperties(function Notification() {}, {
        requestPermission: { value: requestPermission },
        permission: { get: () => permission },
      }),
    );
    const registration = { pushManager: { getSubscription: async () => existing, subscribe: async () => sub } };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve(registration), getRegistration: async () => registration },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('is not there without a push key in this deployment', async () => {
    show({}, null);
    await screen.findByText(T.notifications.matrixTitle);
    expect(screen.queryByTestId('push-device')).toBeNull();
  });

  it('never asks for permission on load; Turn on asks, registers this browser and turns Push on when no row had it', async () => {
    const calls = show({ 'push_tokens.register': () => ({ push_token_id: 'tok-1' }), 'notification_prefs.put': (a) => a.body });
    const card = await screen.findByTestId('push-device');
    expect(within(card).getByText(D.state.off)).toBeInTheDocument();
    await screen.findByRole('checkbox', { name: 'Reviews and replies: Push (app and browser)' });
    expect(requestPermission).not.toHaveBeenCalled();
    // The live region is there, empty, before the click, so its confirmation is read out when it appears.
    const live = within(card).getByRole('status');
    expect(live).toBeEmptyDOMElement();
    fireEvent.click(within(card).getByRole('button', { name: D.turnOn }));
    expect(await within(card).findByText(D.onWithCategories)).toBe(live);
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(within(card).getByText(D.state.on)).toBeInTheDocument();
    expect(callsOf(calls, 'push_tokens.register')[0]!.args.body).toMatchObject({ platform: 'web', locale: 'en' });
    const puts = callsOf(calls, 'notification_prefs.put').map((c) => (c.args.body as { items: NotificationPreference[] }).items);
    const last = puts.at(-1)!;
    expect(last.find((p) => p.channel === 'push' && p.category === 'appointments')?.enabled).toBe(true);
    expect(last.find((p) => p.channel === 'push' && p.category === 'reviews')?.enabled).toBe(true);
    expect(JSON.parse(window.localStorage.getItem('cp:web:push')!)).toEqual({ userId: 'u', tokenId: 'tok-1', endpoint: sub.endpoint });
  });

  it('leaves the rows alone when Push is already on for one of them (a choice made in any CarPal app)', async () => {
    prefs = ONE_ON;
    const calls = show({ 'push_tokens.register': () => ({ push_token_id: 'tok-1' }), 'notification_prefs.put': (a) => a.body });
    const card = await screen.findByTestId('push-device');
    await screen.findByRole('checkbox', { name: 'Reviews and replies: Push (app and browser)' });
    fireEvent.click(within(card).getByRole('button', { name: D.turnOn }));
    expect(await within(card).findByText(D.onNow)).toBeInTheDocument();
    expect(callsOf(calls, 'notification_prefs.put')).toHaveLength(0);
  });

  it('does not claim the rows are on when saving them fails', async () => {
    show({
      'push_tokens.register': () => ({ push_token_id: 'tok-1' }),
      'notification_prefs.put': () => {
        throw new ApiProblem(500, { code: 'INTERNAL' });
      },
    });
    const card = await screen.findByTestId('push-device');
    await screen.findByRole('checkbox', { name: 'Reviews and replies: Push (app and browser)' });
    fireEvent.click(within(card).getByRole('button', { name: D.turnOn }));
    expect(await within(card).findByText(D.onCheck)).toBeInTheDocument();
    expect(within(card).queryByText(D.onWithCategories)).toBeNull();
  });

  it('does not claim the rows are on when only the first save fails', async () => {
    let n = 0;
    show({
      'push_tokens.register': () => ({ push_token_id: 'tok-1' }),
      'notification_prefs.put': (a) => {
        if (n++ === 0) throw new ApiProblem(503, { code: 'UNAVAILABLE' });
        return a.body;
      },
    });
    const card = await screen.findByTestId('push-device');
    await screen.findByRole('checkbox', { name: 'Reviews and replies: Push (app and browser)' });
    fireEvent.click(within(card).getByRole('button', { name: D.turnOn }));
    expect(await within(card).findByText(D.onCheck)).toBeInTheDocument();
    expect(within(card).queryByText(D.onWithCategories)).toBeNull();
  });

  it('turning off says nothing failed when the account could not be told (push is off here either way)', async () => {
    existing = sub;
    window.localStorage.setItem('cp:web:push', JSON.stringify({ userId: 'u', tokenId: 'tok-1', endpoint: sub.endpoint }));
    permission = 'granted';
    show({
      'push_tokens.revoke': () => {
        throw new ApiProblem(503, { code: 'UNAVAILABLE' });
      },
    });
    const card = await screen.findByTestId('push-device');
    fireEvent.click(await within(card).findByRole('button', { name: D.turnOff }));
    expect(await within(card).findByText(D.state.off)).toBeInTheDocument();
    expect(within(card).queryByRole('alert')).toBeNull();
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  it('offers to use this browser for this account when it gets pushes of another one', async () => {
    existing = sub;
    let first = true;
    show({
      'push_tokens.register': () => {
        if (first) {
          first = false;
          throw new ApiProblem(409, { code: 'DUPLICATE' });
        }
        return { push_token_id: 'tok-2' };
      },
      'notification_prefs.put': (a) => a.body,
    });
    const card = await screen.findByTestId('push-device');
    fireEvent.click(within(card).getByRole('button', { name: D.turnOn }));
    expect(await within(card).findByRole('alert')).toHaveTextContent(D.otherAccount);
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole('button', { name: D.useHere }));
    expect(await within(card).findByText(D.state.on)).toBeInTheDocument();
    // The old subscription (another account's) was dropped before this one was made.
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('says notifications are blocked when the browser denies them, with no button to press', async () => {
    permission = 'denied';
    show();
    const card = await screen.findByTestId('push-device');
    expect(within(card).getByText(D.state.denied)).toBeInTheDocument();
    expect(within(card).queryByRole('button')).toBeNull();
  });
});
