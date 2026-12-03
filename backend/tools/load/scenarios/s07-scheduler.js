// S-07 Scheduler fan-out: the reminder and monthly odometer-prompt sweeps for N vehicles run in the backend's own
// worker, in the same process as the API. This script is S-01's discovery load, tagged S-07: run it while the sweep
// runs (README.md: seed the vehicles with S-04 first, then trigger or wait for the sweep) and compare its latencies
// with a plain S-01 run of the same profile.
import discovery from './s01-discovery.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

export const options = profile([
  'ssr.home',
  'ssr.city',
  'ssr.search',
  'search.run',
  'search.page',
  'map.pins',
  'public.org_get',
  'ssr.shop',
]);
export default discovery;
export const handleSummary = summary('S-07');
