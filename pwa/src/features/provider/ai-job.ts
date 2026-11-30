// AI drafts of the Workshop (PRV-GD-06): an ai.* operation answers 202 with a Job, polled through jobs.get until it
// is done, then the insight is read with ai.insight_get. Used by the slot suggestion (PW3) and the review reply draft
// (PW5). The caller shows the result as a labelled draft; with the AI off the screens work without it.
import type { AiInsight, Job } from '@carpal/api-contracts';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';

const JOB_TIMEOUT_MS = 60_000;

/** Starts an AI job and waits for its insight; null when the job failed or produced no insight in time. */
export async function runInsightJob(api: ApiClient, start: () => Promise<Job>): Promise<AiInsight | null> {
  let job = await start();
  const started = Date.now();
  while ((job.status === 'queued' || job.status === 'running') && Date.now() - started < JOB_TIMEOUT_MS) {
    const res = await api.call('jobs.get', { path: { job_id: job.id } });
    job = res.data;
    if (job.status === 'queued' || job.status === 'running') await new Promise((r) => setTimeout(r, res.pollAfterMs ?? 1_000));
  }
  if (job.status !== 'succeeded' || job.result?.type !== 'ai_insight') return null;
  return api.api('ai.insight_get', { path: { insight_id: job.result.id } });
}

/** An AI problem that means "no AI for this business now": off, not in the plan, flag off, rate limit. */
export const aiOff = (err: unknown) =>
  err instanceof ApiProblem &&
  (err.code === 'AI_UNAVAILABLE' || err.code === 'FEATURE_DISABLED' || err.status === 403 || err.status === 429 || err.status === 503);
