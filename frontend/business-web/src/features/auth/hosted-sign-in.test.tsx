// PP1b.T5 (copied from pwa/src/features/auth/hosted-sign-in.test.tsx, P4.T1-T5): the hosted sign-in's steps with the
// real providers and a fake typed client (auth operations on the auth host): code → complete; password → second
// factor; phone → code by text; lock; expiry; reset. Account creation is the PWA's (PP1b): "Create an account" links
// there and auth.signup is never called.
import type { OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { goTo } from '@/lib/browser';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/locales';
import { HostedSignIn, type HostedSignInProps, type SigninConfig } from './hosted-sign-in';

vi.mock('@/lib/browser', async (orig) => ({ ...(await orig<typeof import('@/lib/browser')>()), goTo: vi.fn() }));

type Handlers = Partial<Record<OperationId, (args: Record<string, unknown>) => unknown>>;

const CONFIG: SigninConfig = {
  phoneSignin: true,
  countryCodes: ['+98'],
  strictAuth: false,
  supportEmail: 'support@carpals.ir',
  pwaUrl: 'https://pwa.carpals.ir',
};

function renderApp(ui: ReactNode, o: { locale?: Locale; handlers?: Handlers } = {}) {
  const locale = o.locale ?? 'fa';
  const calls: { opId: string; args: Record<string, unknown> }[] = [];
  const api = vi.fn(async (opId: string, args: Record<string, unknown> = {}) => {
    calls.push({ opId, args });
    const h = o.handlers?.[opId as OperationId];
    if (!h) throw new ApiProblem(501, { code: 'NOT_IMPLEMENTED' });
    return h(args);
  });
  const client = {
    api,
    call: vi.fn(async (opId: string, args: Record<string, unknown>) => ({ data: await api(opId, args), status: 200, etag: null })),
    etags: new EtagCache(),
    gate: new OperationGate(),
  } as unknown as ApiClient;
  const utils = render(
    <I18nProvider locale={locale} resources={pickNamespaces(BUNDLED[locale], NAMESPACES)}>
      <FormatProvider timeZone="UTC" distanceUnit="km">
        <ApiProvider client={client}>{ui}</ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return { ...utils, api: { calls } };
}

const RESUME = '/id/oauth/authorize?state=st';
const props = (over: Partial<HostedSignInProps> = {}, config: Partial<SigninConfig> = {}): HostedSignInProps => ({
  interactionId: 'ia-1',
  resumeUrl: RESUME,
  restartUrl: '/bff/login/restart?state=st',
  screen: 'signin',
  context: null,
  config: { ...CONFIG, ...config },
  ...over,
});

beforeEach(() => {
  vi.mocked(goTo).mockClear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.cookie = 'cp_keep=; Max-Age=0; Path=/';
});

afterEach(() => {
  vi.useRealTimers();
});

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pasteCode = (code: string) =>
  fireEvent.paste(screen.getAllByRole('textbox', { name: /Digit 1 of 6/ })[0]!, { clipboardData: { getData: () => code } });

describe('code sign-in (S-AUTH-07) and account creation elsewhere (PP1b)', () => {
  it('an email gets a code; the right code completes and goes back to the authorize request', async () => {
    const handlers: Handlers = { 'auth.otp_start': () => ({}), 'auth.otp_verify': () => ({ next: 'complete' }) };
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'sara@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeInTheDocument();
    expect(api.calls[0]).toEqual({
      opId: 'auth.otp_start',
      args: { body: { interaction_id: 'ia-1', channel: 'email', destination: 'sara@test.carpal.app', purpose: 'signin' } },
    });
    pasteCode('123456');
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(RESUME));
    expect(api.calls.map((c) => c.opId)).toEqual(['auth.otp_start', 'auth.otp_verify']);
  });

  it('"Create account" opens the PWA sign-up and never calls auth.signup', () => {
    const { api } = renderApp(<HostedSignIn {...props({ screen: 'signup' })} />, { locale: 'en' });
    expect(screen.getByRole('heading', { name: 'Create your account in the CarPal app' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create an account in CarPal' })).toHaveAttribute('href', 'https://pwa.carpals.ir/en/signup');
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });
});

describe('sign in (S-AUTH-02)', () => {
  it('password: the same message for any failure, then the second factor (TOTP or recovery code)', async () => {
    let attempts = 0;
    const handlers: Handlers = {
      'auth.signin_password': () => {
        attempts += 1;
        if (attempts === 1) throw new ApiProblem(401, { code: 'INVALID_CREDENTIALS' });
        return { next: 'mfa', mfa_methods: ['totp_mfa'] };
      },
      'auth.mfa_verify': (args) => {
        const body = args.body as { method: string };
        if (body.method === 'totp_mfa') throw new ApiProblem(401, { code: 'INVALID_CREDENTIALS' });
        return { next: 'complete' };
      },
    };
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'sara@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Use password' }));
    type('Password', 'wrong password');
    fireEvent.click(screen.getByLabelText('Keep me signed in on this device'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Email or password is not correct.')).toBeInTheDocument();
    expect(document.cookie).toContain('cp_keep=0');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Two-step sign-in' })).toBeInTheDocument();
    pasteCode('123456');
    expect(await screen.findByText('That code is not right. Try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));
    type('Recovery code', 'ABCD-EFGH-1234');
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(RESUME));
    expect(api.calls.at(-1)).toEqual({
      opId: 'auth.mfa_verify',
      args: { body: { interaction_id: 'ia-1', method: 'recovery_code', recovery_code: 'ABCD-EFGH-1234' } },
    });
    expect(window.localStorage.getItem('cp:signin-method')).toBe('password');
  });

  it('a self-deactivated account: a correct sign-in offers reactivation, then the sign-in finishes (contract 1.2.0)', async () => {
    const handlers: Handlers = {
      'auth.signin_password': () => ({ next: 'reactivate' }),
      'auth.reactivate': () => ({ next: 'complete' }),
    };
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'sara@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Use password' }));
    type('Password', 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Your account is deactivated' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate my account' }));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(RESUME));
    expect(api.calls.at(-1)).toEqual({ opId: 'auth.reactivate', args: { body: { interaction_id: 'ia-1' } } });
  });

  it('"Not now" leaves a deactivated account as it is', async () => {
    const handlers: Handlers = { 'auth.signin_password': () => ({ next: 'reactivate' }) };
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'sara@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Use password' }));
    type('Password', 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(api.calls.some((c) => c.opId === 'auth.reactivate')).toBe(false);
  });

  it('phone: a code by text in E.164, enumeration-safe wording; passwords need the email', async () => {
    const handlers: Handlers = { 'auth.otp_start': () => ({}), 'auth.otp_verify': () => ({ next: 'complete' }) };
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', '0912 345 4567');
    expect(screen.getByRole('button', { name: 'Use password' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeInTheDocument();
    expect(api.calls[0]!.args).toEqual({
      body: { interaction_id: 'ia-1', channel: 'sms', destination: '+989123454567', purpose: 'signin' },
    });
    expect(screen.getByText(/If .*\+98 912 \*\*\* 4567.* belongs to a CarPal account/)).toBeInTheDocument();
    // "Change" goes back to the form.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('refuses numbers outside the region before sending (BA-13)', async () => {
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en' });
    type('Mobile number or email', '+49 30 1234567');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('We can’t send text messages to this country yet. Use your email address.')).toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });

  it('a wrong code clears the boxes and says so', async () => {
    const handlers: Handlers = {
      'auth.otp_start': () => ({}),
      'auth.otp_verify': () => {
        throw new ApiProblem(422, { code: 'CODE_INVALID' });
      },
    };
    renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'sara@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Enter your code' });
    pasteCode('111111');
    expect(await screen.findByText('That code is not right or has expired. Try again, or send a new code.')).toBeInTheDocument();
    for (const box of screen.getAllByRole('textbox', { name: /Digit \d of 6/ })) expect(box).toHaveValue('');
  });

  it('a timed lock (429) shows the countdown; an expired interaction (410) offers a restart', async () => {
    const handlers: Handlers = {
      'auth.signin_password': () => {
        throw new ApiProblem(429, { code: 'RATE_LIMITED' }, { retryAfterMs: 125_000 });
      },
      'auth.otp_start': () => {
        throw new ApiProblem(410, { code: 'LINK_EXPIRED' });
      },
    };
    renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'sara@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Use password' }));
    type('Password', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Sign-in is paused' })).toBeInTheDocument();
    expect(screen.getByText(/^2:0\d$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to log in' }));

    fireEvent.click(screen.getByRole('button', { name: 'Send me a code' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'This sign-in page expired' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start again' })).toHaveAttribute('href', '/bff/login/restart?state=st');
  });

  it('without a known interaction the page is "expired" from the start', () => {
    renderApp(<HostedSignIn {...props({ resumeUrl: null })} />, { locale: 'fa' });
    expect(screen.getByRole('heading', { name: 'این صفحه ورود منقضی شد' })).toBeInTheDocument();
  });
});

describe('email only while SMS is a mock (PB-11, CARPAL_WEB_PHONE_SIGNIN off)', () => {
  it('sign-in offers email only and refuses a mobile number without sending anything', async () => {
    const { api } = renderApp(<HostedSignIn {...props({}, { phoneSignin: false })} />, { locale: 'en' });
    expect(screen.queryByLabelText('Mobile number or email')).not.toBeInTheDocument();
    expect(screen.getByText('We’ll send you a code by email, or use your password.')).toBeInTheDocument();
    type('Email', '0912 345 4567');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Sign-in with a mobile number is not available yet. Use your email address.')).toBeInTheDocument();
    expect(api.calls).toEqual([]);
    expect(document.body.textContent).not.toMatch(/text message|by text|SMS/i);
  });

  it('with the flag on, the phone field and the mobile identifier are offered', () => {
    renderApp(<HostedSignIn {...props()} />, { locale: 'en' });
    expect(screen.getByLabelText('Mobile number or email')).toBeInTheDocument();
  });
});

describe('forgot password (S-AUTH-08)', () => {
  it('always the same answer', async () => {
    const handlers: Handlers = { 'auth.password_reset_start': () => ({}) };
    const { api } = renderApp(<HostedSignIn {...props()} />, { locale: 'en', handlers });
    type('Mobile number or email', 'nobody@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByLabelText('Email')).toHaveValue('nobody@test.carpal.app');
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
    expect(await screen.findByText(/If this email belongs to an account, we sent it a link/)).toBeInTheDocument();
    expect(api.calls).toEqual([{ opId: 'auth.password_reset_start', args: { body: { email: 'nobody@test.carpal.app' } } }]);
  });
});
