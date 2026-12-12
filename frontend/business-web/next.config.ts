import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const appDir = dirname(fileURLToPath(import.meta.url));
const repoDir = join(appDir, '..', '..');

// Copied from pwa/next.config.ts. The linked packages (@carpal/api-contracts, @carpal/business-ui, @carpal/i18n,
// @carpal/region-config) live in ../../shared and ship TypeScript sources; Turbopack keeps this app as its root and
// follows the pnpm links into shared/ through an additional root, instead of widening the root to the repository.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@carpal/api-contracts', '@carpal/bff', '@carpal/business-ui', '@carpal/i18n', '@carpal/region-config'],
  // @carpal/bff (provider plan PP2.T0) has no node_modules of its own: its one dependency, jose, is this app's copy.
  turbopack: { root: appDir, resolveAlias: { jose: './node_modules/jose' } },
  experimental: {
    // The root layout lives under [locale]; URLs that match no route get app/global-not-found.tsx (as in the PWA).
    globalNotFound: true,
    turbopackAdditionalRoots: {
      shared: { path: join(repoDir, 'shared') },
    },
  },
};

export default nextConfig;
