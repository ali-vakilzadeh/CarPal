// Runs a TypeScript tool that boots the Nest app in-process (tools/load/seed-providers.ts) with decorator metadata,
// which tsx (esbuild) does not emit, so Nest's dependency injection cannot resolve constructor parameters under tsx.
// Compiles .ts with @swc/core as the integration tests do (vitest + unplugin-swc), with the tsconfig.json settings:
// legacy decorators, decorator metadata, define semantics for class fields (target ES2024).
//
//   node --conditions=source --import ./tools/swc-register.mjs tools/load/seed-providers.ts ...
//
// Resolution follows the sources: '#libs/x/index.js' and './x.js' load x.ts when no .js file exists.
import { register } from 'node:module';

if (!import.meta.url.includes('?hooks')) {
  register(`${import.meta.url}?hooks`, import.meta.url);
}

export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.endsWith('.js')) throw err;
    return next(`${specifier.slice(0, -3)}.ts`, context);
  }
}

export async function load(url, context, next) {
  if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, context);
  const [{ readFile }, { fileURLToPath }, swc] = await Promise.all([import('node:fs/promises'), import('node:url'), import('@swc/core')]);
  const filename = fileURLToPath(url);
  const { code } = await swc.transform(await readFile(filename, 'utf8'), {
    filename,
    sourceMaps: 'inline',
    module: { type: 'es6' },
    jsc: {
      target: 'es2022',
      parser: { syntax: 'typescript', decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true, useDefineForClassFields: true },
      keepClassNames: true,
    },
  });
  return { format: 'module', source: code, shortCircuit: true };
}
