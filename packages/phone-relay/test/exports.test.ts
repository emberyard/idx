import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  exports: Record<string, { default: string; types: string; '@idx/source': string }>;
};

describe('a plain Node process can load the relay', () => {
  it('hands Node the emitted JavaScript, and keeps the TypeScript for the source condition', () => {
    for (const entry of Object.values(pkg.exports)) {
      expect(entry.default.endsWith('.js')).toBe(true);
      expect(entry.default.includes('/src/')).toBe(false);
      expect(entry.types.endsWith('.d.ts')).toBe(true);
      expect(entry['@idx/source'].endsWith('.ts')).toBe(true);
    }
  });
});
