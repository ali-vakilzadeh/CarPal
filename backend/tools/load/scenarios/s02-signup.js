// S-02 Sign-up burst: auth.signup with PoW through the PWA's /id proxy and the terms and privacy versions in force
// (policy.current). The accounts stay unverified (pending_verification) on the .test domain. SEND_CODES=1 also asks
// for the verification code (auth.otp_start), which queues mail: only with SIGNUP_DOMAIN set to a catch-all mailbox
// domain you own, never toward real people, and mind the SMTP host's hourly limit (that queueing is what S-02 measures).
import { check } from 'k6';
import { id, think } from '../lib/browser.js';
import { policyVersion, startSignin } from '../lib/auth.js';
import { LOCALE, SIGNUP_DOMAIN, requirePwa } from '../lib/env.js';
import { powHeader } from '../lib/pow.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

requirePwa();
if (!/\.test$/.test(SIGNUP_DOMAIN) && __ENV.SEND_CODES === '1' && __ENV.I_OWN_SIGNUP_DOMAIN !== '1')
  throw new Error('SEND_CODES with a real SIGNUP_DOMAIN needs I_OWN_SIGNUP_DOMAIN=1 (a catch-all mailbox you own)');

export const options = profile(['GET /bff/login', 'GET /id/oauth/authorize', 'POST /id/oauth/challenge', 'auth.signup', 'auth.otp_start']);

export default function signup() {
  const s = startSignin('signup');
  if (!s) return;
  const email = `s02-${Date.now().toString(36)}-${__VU}-${__ITER}@${SIGNUP_DOMAIN}`;
  const res = id(
    '/v1/auth/signup',
    {
      interaction_id: s.interaction,
      full_name: 'Load Tester',
      email,
      password: `s02 ${email} load run`,
      locale: LOCALE,
      terms_version: policyVersion('terms'),
      privacy_policy_version: policyVersion('privacy'),
    },
    { pow: powHeader('signup'), name: 'auth.signup' },
  );
  check(res, { 'signup asks to verify the email': (r) => (r.status === 200 || r.status === 202) && r.json('next') === 'verify_email' });
  if (__ENV.SEND_CODES === '1' && res.status < 300)
    check(
      id(
        '/v1/auth/otp/start',
        { interaction_id: s.interaction, channel: 'email', destination: email, purpose: 'verify' },
        { pow: powHeader('signin'), name: 'auth.otp_start' },
      ),
      { 'code queued (202)': (r) => r.status === 202 },
    );
  think(1, 0);
}

export const handleSummary = summary('S-02');
