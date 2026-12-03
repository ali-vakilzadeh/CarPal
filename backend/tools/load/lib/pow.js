// Proof of work as the PWA solves it (pwa/src/lib/api/pow-search.ts; backend modules/identity/domain/credentials.ts):
// SHA-256(prefix + decimal nonce) with `bits` leading zero bits; the CarPal-PoW header is "<challenge_id>.<nonce>".
// The challenge comes from /id/oauth/challenge through the PWA's /id proxy, as browserPow() asks for it. The solving
// cost lands on the load generator (18 bits ≈ 262,000 hashes per proof): watch its CPU in S-02 and S-03.
import crypto from 'k6/crypto';
import http from 'k6/http';
import { PWA_URL } from './env.js';

export function leadingZeroBits(buffer) {
  const bytes = new Uint8Array(buffer);
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(bytes[i]) - 24;
  }
  return bits;
}

export function solve(prefix, bits) {
  for (let i = 0; i < 1 << 26; i++) if (leadingZeroBits(crypto.sha256(prefix + i, 'binary')) >= bits) return String(i);
  throw new Error('proof of work: no solution');
}

/** A fresh CarPal-PoW header value for a purpose (signin, signup, review, invitation). */
export function powHeader(purpose) {
  const res = http.post(`${PWA_URL}/id/oauth/challenge`, JSON.stringify({ purpose }), {
    headers: { origin: PWA_URL, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', accept: 'application/json' },
    tags: { name: 'POST /id/oauth/challenge' },
  });
  if (res.status !== 200) throw new Error(`pow challenge: ${res.status} ${res.body}`);
  const c = res.json();
  return `${c.challenge_id}.${solve(c.prefix, c.difficulty_bits)}`;
}
