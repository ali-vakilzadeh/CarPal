// /sw.js (provider plan PP13.T1): the service worker, the committed bundle of src/sw/ (tools/build-sw.mjs) behind its
// settings. The version joins the bundle hash and the Next.js build id, so every new build is a new worker. Served
// without caching and with a script-only CSP of its own (the worker's policy). Adapted from pwa/src/app/sw.js/route.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serverEnv } from '@/server/env';
import { SW_BUNDLE, SW_BUNDLE_HASH } from '@/sw/generated/bundle';
import type { WorkerConfig } from '@/sw/model';

export const dynamic = 'force-dynamic';

let buildId: string | undefined;
function nextBuildId(): string {
  if (buildId === undefined) {
    try {
      buildId = readFileSync(join(process.cwd(), '.next', 'BUILD_ID'), 'utf8')
        .trim()
        .slice(0, 40);
    } catch {
      buildId = 'dev';
    }
  }
  return buildId;
}

export function GET(): Response {
  const config: WorkerConfig = {
    version: [SW_BUNDLE_HASH, nextBuildId()].join('-'),
    pwaUrl: serverEnv().CARPAL_WEB_PWA_URL.replace(/\/$/, ''),
  };
  return new Response(`self.__CARPAL_WEB_SW__=${JSON.stringify(config)};\n${SW_BUNDLE}\n`, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-cache, max-age=0',
      'service-worker-allowed': '/',
      'content-security-policy': "default-src 'self'; script-src 'self'",
      'x-content-type-options': 'nosniff',
    },
  });
}
