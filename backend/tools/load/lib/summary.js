// The result file of a run (T1.11 acceptance: p50/p95/p99, errors, throughput): results/<scenario>-<profile>-<time>.json
// plus a short text on stdout. Per-call numbers are in the `by_name` table (the `name` tag of each request).
import { OUT_DIR, PROFILE, PWA_URL, CONSOLE_URL } from './env.js';

const pick = (m) =>
  m && m.values
    ? {
        count: m.values.count,
        rate: m.values.rate,
        avg: m.values.avg,
        p50: m.values.med,
        p95: m.values['p(95)'],
        p99: m.values['p(99)'],
        max: m.values.max,
      }
    : null;

export function summary(scenario) {
  return (data) => {
    const m = data.metrics;
    const byName = {};
    for (const [key, value] of Object.entries(m)) {
      const sub = /^http_req_duration\{name:(.+)\}$/.exec(key);
      if (sub) byName[sub[1]] = pick(value);
    }
    const failedChecks = [];
    const walk = (g) => {
      for (const c of g.checks || []) if (c.fails > 0) failedChecks.push(`${c.name}: ${c.fails} of ${c.passes + c.fails}`);
      for (const sub of g.groups || []) walk(sub);
    };
    walk(data.root_group);
    const result = {
      scenario,
      profile: PROFILE,
      target: scenario === 'S-08' ? CONSOLE_URL : PWA_URL,
      finished_at: new Date().toISOString(),
      duration_ms: data.state.testRunDurationMs,
      http_req_duration_ms: pick(m.http_req_duration),
      throughput_rps: m.http_reqs ? m.http_reqs.values.rate : 0,
      requests: m.http_reqs ? m.http_reqs.values.count : 0,
      error_rate: m.http_req_failed ? m.http_req_failed.values.rate : null,
      rate_limited: m.rate_limited ? m.rate_limited.values.count : 0,
      checks_passed_rate: m.checks ? m.checks.values.rate : null,
      iterations: m.iterations ? m.iterations.values.count : 0,
      vus_max: m.vus_max ? m.vus_max.values.max : null,
      by_name: byName,
      failed_checks: failedChecks,
      thresholds_failed: Object.entries(m)
        .filter(([, v]) => v.thresholds && Object.values(v.thresholds).some((t) => !t.ok))
        .map(([k]) => k),
    };
    const file = `${OUT_DIR}/${scenario}-${PROFILE}-${result.finished_at.replace(/[:.]/g, '-')}.json`;
    const d = result.http_req_duration_ms || {};
    const f = (x) => (typeof x === 'number' ? x.toFixed(1) : '-');
    const text =
      `${scenario} (${PROFILE}) → ${result.target}\n` +
      `  requests ${result.requests}, ${f(result.throughput_rps)} req/s, errors ${f((result.error_rate || 0) * 100)} %, 429 ${result.rate_limited}\n` +
      `  latency ms p50 ${f(d.p50)}  p95 ${f(d.p95)}  p99 ${f(d.p99)}  max ${f(d.max)}\n` +
      `  checks ${f((result.checks_passed_rate || 0) * 100)} % passed; result file ${file}\n` +
      failedChecks.map((c) => `  failed check: ${c}\n`).join('');
    return { [file]: `${JSON.stringify(result, null, 2)}\n`, stdout: text };
  };
}
