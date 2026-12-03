// Run profiles (README.md): PROFILE=smoke (1 VU, 1 iteration: does the script still work), load (ramp to VUS and hold),
// soak (S-09: 50 % of VUS for SOAK_DURATION, default 4 h), spike (S-10: VUS, then 5x VUS for 2 min, then back) and
// limits (a short burst that is expected to meet 429: proves the rate limits fire). VUS defaults to 10.
// `names`: the request names of the scenario, so the summary gets per-call latencies (k6 lists a tagged sub-metric
// only when a threshold names it).
import { PROFILE } from './env.js';

const VUS = Number(__ENV.VUS || 10);
const HOLD = __ENV.HOLD || '10m';

export function executor(vus = VUS) {
  const VUS_ = Math.max(1, vus);
  switch (PROFILE) {
    case 'smoke':
      return { executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration: '5m' };
    case 'load':
      return {
        executor: 'ramping-vus',
        startVUs: 0,
        stages: [
          { duration: '2m', target: VUS_ },
          { duration: HOLD, target: VUS_ },
          { duration: '1m', target: 0 },
        ],
        gracefulRampDown: '30s',
      };
    case 'soak':
      return {
        executor: 'ramping-vus',
        startVUs: 0,
        stages: [
          { duration: '5m', target: Math.max(1, Math.round(VUS_ / 2)) },
          { duration: __ENV.SOAK_DURATION || '4h', target: Math.max(1, Math.round(VUS_ / 2)) },
          { duration: '2m', target: 0 },
        ],
      };
    case 'spike':
      return {
        executor: 'ramping-vus',
        startVUs: 0,
        stages: [
          { duration: '1m', target: VUS_ },
          { duration: '10s', target: VUS_ * 5 },
          { duration: '2m', target: VUS_ * 5 },
          { duration: '10s', target: VUS_ },
          { duration: '3m', target: VUS_ },
          { duration: '30s', target: 0 },
        ],
      };
    case 'limits':
      return { executor: 'constant-vus', vus: Math.min(VUS_, 5), duration: '1m' };
    default:
      throw new Error(`PROFILE ${PROFILE}: use smoke, load, soak, spike or limits`);
  }
}

function thresholdsFor(names) {
  const thresholds = {
    // Errors other than expected statuses; the limits profile counts 429 as expected (see setResponseCallback).
    http_req_failed: [PROFILE === 'limits' ? 'rate<1' : 'rate<0.01'],
    http_req_duration: ['p(95)<2000'],
    checks: [PROFILE === 'limits' ? 'rate>=0' : 'rate>0.99'],
  };
  for (const n of names) thresholds[`http_req_duration{name:${n}}`] = ['max>=0'];
  return thresholds;
}

const COMMON = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  // A signed-in VU keeps its session across iterations (sign-in is S-03's subject, not every scenario's).
  noCookiesReset: true,
};

export function options(names = [], extra = {}) {
  return {
    ...COMMON,
    scenarios: { main: { ...executor(), exec: 'default' } },
    thresholds: thresholdsFor(names),
    ...extra,
  };
}

/** S-09 and S-10: several scenarios at once, each with its share of VUS (weights add up to 1). */
export function mixedOptions(parts, names = []) {
  const scenarios = {};
  for (const [exec, weight] of Object.entries(parts)) scenarios[exec] = { ...executor(Math.round(VUS * weight)), exec };
  return { ...COMMON, scenarios, thresholds: thresholdsFor(names) };
}
