import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** IDX-1335: the host ships `@idx/link` (step-up checks). A packaged host is plain Node: it must get emitted JavaScript, never TypeScript. */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  exports: Record<string, { default: string; types: string; '@idx/source': string }>;
  scripts: Record<string, string>;
};

describe('a plain Node process can load the link package', () => {
  it('hands Node the emitted JavaScript, and keeps the TypeScript for the source condition', () => {
    for (const entry of Object.values(pkg.exports)) {
      expect(entry.default.endsWith('.js')).toBe(true);
      expect(entry.default.startsWith('./dist/')).toBe(true);
      expect(entry.types.endsWith('.d.ts')).toBe(true);
      expect(entry['@idx/source'].endsWith('.ts')).toBe(true);
    }
    expect(pkg.scripts.build).toMatch(/tsc -p tsconfig\.build\.json/);
  });

  it('its sources import siblings as .js, so the emitted files resolve under Node', () => {
    const index = readFileSync(join(root, 'src/index.ts'), 'utf8');
    expect(index).not.toMatch(/from '\.\/[^']+\.ts'/);
  });
});
