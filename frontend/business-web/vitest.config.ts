import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Projects (copied from pwa/vitest.config.ts; business-ui's own tests run in pwa, which also lints it):
//   unit         *.test.ts      node, no network (src/ and tools/)
//   dom          *.test.tsx     jsdom + Testing Library (components)
//   integration  *.int.test.ts  against the live backend (`pnpm dev` in backend/; from PP1b on)
const appDir = dirname(fileURLToPath(import.meta.url));

const shared = {
  plugins: [react()],
  resolve: {
    alias: {
      '@': join(appDir, 'src'),
      // 'server-only' throws outside the React server build; tests import server modules directly.
      'server-only': join(appDir, 'tests', 'setup', 'server-only.ts'),
    },
    // Linked packages outside this app (@carpal/business-ui, @carpal/bff) take React, jose, the contract and the test
    // libraries of this app (R-05).
    dedupe: ['react', 'react-dom', '@testing-library/react', 'jose', '@carpal/api-contracts'],
  },
  server: { fs: { allow: [appDir, join(appDir, '..', '..', 'shared')] } },
};

export default defineConfig({
  test: {
    projects: [
      {
        ...shared,
        test: { name: 'unit', include: ['src/**/*.test.ts', 'tools/**/*.test.ts'], exclude: ['**/*.int.test.ts'], environment: 'node' },
      },
      {
        ...shared,
        test: {
          name: 'dom',
          include: ['src/**/*.test.tsx'],
          environment: 'jsdom',
          setupFiles: ['tests/setup/dom.ts'],
          testTimeout: 15_000,
        },
      },
      {
        ...shared,
        test: { name: 'integration', include: ['src/**/*.int.test.ts'], environment: 'node', fileParallelism: false },
      },
    ],
  },
});
