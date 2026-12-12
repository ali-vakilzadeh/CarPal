// PB-12 / NI-P13-13: the sign-in forms prefetch a proof of work in strict mode; browserPow uses it once, and only
// while its challenge has more than 30 s left.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserPow, prefetchPow } from './browser';

vi.mock('./pow', () => ({ solvePowChallenge: vi.fn(async (prefix: string) => `nonce-${prefix}`) }));

function challenges(expiresInMs = 5 * 60_000) {
  let n = 0;
  const calls: string[] = [];
  const doFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(init?.body));
    n++;
    return Response.json({
      challenge_id: `ch-${n}`,
      prefix: `p${n}`,
      difficulty_bits: 4,
      expires_at: new Date(Date.now() + expiresInMs).toISOString(),
    });
  }) as unknown as typeof fetch;
  return { doFetch, calls };
}

afterEach(() => vi.useRealTimers());

describe('prefetched proof of work', () => {
  it('is solved once ahead and used once; the next call solves a fresh one', async () => {
    const { doFetch, calls } = challenges();
    await prefetchPow('signup', doFetch);
    await prefetchPow('signup', doFetch); // already there: no second challenge
    expect(calls).toEqual(['{"purpose":"signup"}']);
    expect(await browserPow('signup', doFetch)).toBe('ch-1.nonce-p1');
    expect(await browserPow('signup', doFetch)).toBe('ch-2.nonce-p2');
  });

  it('is dropped when its challenge is about to expire', async () => {
    const { doFetch } = challenges(10_000);
    await prefetchPow('signin', doFetch);
    expect(await browserPow('signin', doFetch)).toBe('ch-2.nonce-p2');
  });
});
