// S-09 Soak (PROFILE=soak: S-01..S-05 mixed at 50 % of VUS for SOAK_DURATION, default 4 h; watch the backend's memory:
// sessions, rate windows and idempotency keys are held in memory in lite mode) and S-10 Spike (PROFILE=spike: VUS,
// then 5x VUS for 2 minutes: 429 rather than 5xx, recovery without a restart). The share of each scenario follows the
// expected TE1 traffic: mostly guests, then garage use, a few sign-ups, sign-ins and bookings.
import discovery from './s01-discovery.js';
import signup from './s02-signup.js';
import storm from './s03-signin.js';
import garage from './s04-garage.js';
import booking from './s05-booking.js';
import { PROFILE } from '../lib/env.js';
import { mixedOptions } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

export { discovery, signup, storm, garage, booking };

export const options = mixedOptions({ discovery: 0.5, garage: 0.25, storm: 0.1, booking: 0.1, signup: 0.05 }, [
  'search.run',
  'map.pins',
  'ssr.home',
  'auth.signin_password',
  'auth.signup',
  'vehicles.mileage_add',
  'appointments.create',
]);

export const handleSummary = summary(PROFILE === 'spike' ? 'S-10' : PROFILE === 'soak' ? 'S-09' : 'S-mixed');
