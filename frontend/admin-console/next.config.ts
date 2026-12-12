import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const appDir = dirname(fileURLToPath(import.meta.url));
const repoDir = join(appDir, '..', '..');

// Copied from pwa/next.config.ts (GD-01). The linked packages (@carpal/api-contracts, @carpal/i18n,
// @carpal/region-config) live in ../../shared and ship TypeScript sources; Turbopack keeps this app as its root and
// follows the pnpm links into shared/ through an additional root, instead of widening the root to the repository.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@carpal/api-contracts', '@carpal/bff', '@carpal/i18n', '@carpal/region-config'],
  // @carpal/bff (provider plan PP2.T0) has no node_modules of its own: its one dependency, jose, is this app's copy.
  turbopack: { root: appDir, resolveAlias: { jose: './node_modules/jose' } },
  // authInterrupts: forbidden() renders the no-permission page with status 403 (AC1.T5, AC4.T6).
  experimental: {
    authInterrupts: true,
    turbopackAdditionalRoots: {
      shared: { path: join(repoDir, 'shared') },
    },
  },
};

export default nextConfig;
