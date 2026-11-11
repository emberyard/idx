// Plain node loads release.mjs, which imports config.ts. That file's sibling imports use the
// TypeScript `.js` specifier. This hook maps those to the `.ts` file so the release script can run
// before a build. It does not rewrite a specifier that already resolves.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.js')) {
    try {
      const resolved = await nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      if (existsSync(fileURLToPath(resolved.url))) return resolved;
    } catch {
      // Not a TypeScript sibling. Fall through to the real specifier.
    }
  }
  return nextResolve(specifier, context);
}
