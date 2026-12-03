// Policy texts in force (PWA PB-01/PB-02, backend S15/S15b, Docs/40 §6.7): every acceptance and consent names the
// version of its own text in force (policy.current/{policy_key}); a consent type's text has the consent type's name as
// its key. The backend refuses any other version with 409 POLICY_VERSION_OUTDATED; then the cached version is dropped,
// the person sees that the text changed and acts again (never an automatic retry: consent is to the text they saw).
// Versions are cached per API client for 10 minutes; the text itself is read with usePolicyText (TanStack Query).
import type { ConsentType, PolicyKey } from '@carpal/api-contracts';
import type { ApiClient } from './client';
import { ApiProblem } from './problem';
import { useApiQuery } from './query';

const TTL_MS = 10 * 60_000;
type Cache = Map<PolicyKey, { version: Promise<string>; at: number }>;
const caches = new WeakMap<ApiClient, Cache>();

function cacheOf(api: ApiClient): Cache {
  let c = caches.get(api);
  if (!c) caches.set(api, (c = new Map()));
  return c;
}

/** The version in force of a policy text (cached per client for 10 minutes). */
export function policyVersion(api: ApiClient, key: PolicyKey, now = Date.now()): Promise<string> {
  const cache = cacheOf(api);
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.version;
  const version = api.api('policy.current', { path: { policy_key: key } }).then((p) => p.policy_version);
  cache.set(key, { version, at: now });
  version.catch(() => cache.get(key)?.version === version && cache.delete(key));
  return version;
}

/** The text of a consent type: its PolicyKey has the same name. */
export const consentPolicy = (type: ConsentType): PolicyKey => type;

/** 409 POLICY_VERSION_OUTDATED: a text changed since it was read. Drops every cached version of this client. */
export function policyOutdated(api: ApiClient, err: unknown): boolean {
  if (!(err instanceof ApiProblem) || err.code !== 'POLICY_VERSION_OUTDATED') return false;
  caches.delete(api);
  return true;
}

/** A policy text in force for display (title, Markdown body without HTML, change summary). */
export function usePolicyText(key: PolicyKey | null) {
  return useApiQuery('policy.current', key ? { path: { policy_key: key } } : undefined, {
    staleTime: TTL_MS,
    enabled: key !== null,
  });
}
