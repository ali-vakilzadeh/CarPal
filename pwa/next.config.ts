import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const pwaDir = dirname(fileURLToPath(import.meta.url));

// The linked packages (@carpal/api-contracts, @carpal/bff, @carpal/business-ui, @carpal/i18n, @carpal/region-config) live in ../shared and ship TypeScript sources.
// Turbopack keeps pwa/ as its root and follows the pnpm links into ../shared through an additional root, instead
// of widening the root to the repository (which would also watch backend/, including its database files).
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@carpal/api-contracts', '@carpal/bff', '@carpal/business-ui', '@carpal/i18n', '@carpal/region-config'],
  // @carpal/bff (provider plan PP2.T0) has no node_modules of its own: its one dependency, jose, is this app's copy.
  turbopack: { root: pwaDir, resolveAlias: { jose: './node_modules/jose' } },
  // The root layout is app/[locale]/layout.tsx, so unmatched URLs get their own document (app/global-not-found.tsx).
  // authInterrupts: forbidden() renders the W-SYS-01 "No access" page with status 403 (P3.T8).
  experimental: {
    globalNotFound: true,
    authInterrupts: true,
    turbopackAdditionalRoots: {
      shared: { path: join(pwaDir, '..', 'shared') },
    },
  },
};

export default nextConfig;
