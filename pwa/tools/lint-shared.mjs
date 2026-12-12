// Part of `pnpm lint`: ESLint over the shared packages that have no toolchain of their own, with the rules of this app
// (@carpal/business-ui, provider plan PRV-GD-08; @carpal/bff, PP2.T0). A package has no node_modules of its own and
// ESLint ignores files outside the folder of its config, so ESLint runs from each package's folder with its
// eslint.config.js, which re-exports this app's config.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pwaDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const eslint = join(pwaDir, 'node_modules', 'eslint', 'bin', 'eslint.js');
let status = 0;
for (const pkg of ['business-ui', 'bff']) {
  const run = spawnSync(process.execPath, [eslint, '.'], { cwd: join(pwaDir, '..', 'shared', pkg), stdio: 'inherit' });
  status ||= run.status ?? 1;
}
process.exit(status);
