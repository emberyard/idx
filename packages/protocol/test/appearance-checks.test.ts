import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APPEARANCE_FILES, appearanceFiles, appearanceTestConfig } from '../../../scripts/ci/appearance-checks.mjs';

const root = new URL('../../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

describe('look-and-wording checks do not block (IDX-1154)', () => {
  it('every listed file exists, once, in a package that reads the list', () => {
    expect(new Set(APPEARANCE_FILES).size).toBe(APPEARANCE_FILES.length);
    for (const f of APPEARANCE_FILES) {
      expect(existsSync(new URL(f, root)), f).toBe(true);
      expect(/^(apps\/renderer|apps\/phone|packages\/tokens)\//.test(f), f).toBe(true);
    }
    for (const cfg of ['apps/renderer/vite.config.ts', 'apps/phone/vite.config.ts', 'packages/tokens/vitest.config.ts']) expect(read(cfg)).toContain('appearanceTestConfig(');
  });

  it('the blocking run leaves them out, the appearance run takes only them, "all" changes nothing', () => {
    const files = appearanceFiles('apps/renderer');
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((f) => f.startsWith('src/'))).toBe(true);
    const blocking = appearanceTestConfig('apps/renderer', undefined);
    expect(blocking.exclude).toEqual(expect.arrayContaining(files));
    expect(blocking.exclude).toEqual(expect.arrayContaining(['**/node_modules/**']));
    expect(blocking.include).toBeUndefined();
    expect(appearanceTestConfig('apps/renderer', 'only')).toEqual({ include: files, passWithNoTests: true });
    expect(appearanceTestConfig('apps/renderer', 'all')).toEqual({});
  });

  it('CI runs them in a job that gate does not need', () => {
    const wf = read('.github/workflows/ci.yml');
    expect(wf).toMatch(/\n  appearance:\n/);
    expect(wf).toContain('run: pnpm test:appearance');
    const needs = /\n  gate:\n    needs: \[([^\]]+)\]/.exec(wf)?.[1] ?? '';
    expect(needs).not.toContain('appearance');
    expect(JSON.parse(read('package.json')).scripts['test:appearance']).toContain('IDX_APPEARANCE=only');
  });
});
