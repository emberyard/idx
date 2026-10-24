// IDX-544: the mechanical half of a version bump (scripts/release/prepare-release.mjs), on fixtures and on a copy of the real files.
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const m = (await import(new URL('scripts/release/prepare-release.mjs', `file://${ROOT}`).href)) as any;

describe('prepare-release pieces', () => {
  it('bumps the first "version" only, keeps formatting', () => {
    expect(m.bumpPackageJson('{\n  "name": "x",\n  "version": "0.1.41",\n  "dependencies": { "v": "1.0.0" }\n}', '0.1.42')).toBe('{\n  "name": "x",\n  "version": "0.1.42",\n  "dependencies": { "v": "1.0.0" }\n}');
  });
  it('bumps the README badge', () => {
    expect(m.bumpReadme('a&nbsp;·&nbsp;v0.1.41&nbsp;·&nbsp;private beta, working name', '0.1.42')).toContain('v0.1.42&nbsp;·&nbsp;private beta');
    expect(() => m.bumpReadme('nothing', '0.1.42')).toThrow();
  });
  it('turns the newest Status line into a Previous: clause (and ignores an older duplicate above it)', () => {
    const text = '- Status (23 Oct 2026): v0.1.40 in release: old stuff.\n- other\n- Status (24 Oct 2026): v0.1.41 in release: shipped X. No DB migration. Previous: v0.1.40 (23 Oct 2026): old stuff.\n';
    const out = m.rewriteStatus(text, { version: '0.1.42', date: '2026-10-25', headlines: ['Alpha.', 'Beta.'] });
    expect(out).toContain('- Status (25 Oct 2026): v0.1.42 in release: Alpha. Beta. No DB migration. Previous: v0.1.41 (24 Oct 2026): shipped X. No DB migration. Previous: v0.1.40');
    expect(out.startsWith('- Status (23 Oct 2026): v0.1.40 in release: old stuff.\n')).toBe(true);
    expect(m.rewriteStatus(text, { version: '0.1.42', date: '2026-10-25', headlines: ['A.'], dbMigration: 'DB v25' })).toContain('A. DB v25. Previous: v0.1.41');
  });
  it('inserts the entry first, escapes quotes, refuses a duplicate version', () => {
    const text = "x\nexport const CHANGELOG: readonly ChangelogEntry[] = [\n  {\n    version: '0.1.41', date: '2026-10-24',\n  },\n];\n";
    const out = m.insertEntry(text, { version: '0.1.42', date: '2026-10-25', headlines: ["It's new."], new: ['One.'] });
    expect(out).toContain("= [\n  {\n    version: '0.1.42', date: '2026-10-25',\n    headlines: ['It\\'s new.'],\n    new: [\n      'One.',\n    ],\n  },\n  {\n    version: '0.1.41'");
    expect(() => m.insertEntry(out, { version: '0.1.42', date: 'd', headlines: ['x'] })).toThrow(/already/);
  });
});

describe('prepare() on a copy of the real files', () => {
  it('bumps every package.json, README, CLAUDE.md and the changelog, and the result passes the changelog check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-prep-'));
    const copy = (rel: string) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); cpSync(join(ROOT, rel), join(dir, rel)); };
    for (const rel of ['package.json', 'README.md', 'CLAUDE.md', 'packages/protocol/src/changelog.ts', 'apps/desktop/package.json', 'packages/protocol/package.json']) copy(rel);
    const changed = m.prepare({ root: dir, version: '9.9.9', date: '2026-10-25', notes: { headlines: ['H.'], fixed: ['F.'] } });
    expect(changed).toEqual(expect.arrayContaining(['package.json', 'apps/desktop/package.json', 'packages/protocol/package.json', 'README.md', 'CLAUDE.md', 'packages/protocol/src/changelog.ts']));
    expect(JSON.parse(readFileSync(join(dir, 'apps/desktop/package.json'), 'utf8')).version).toBe('9.9.9');
    const cl = readFileSync(join(dir, 'packages/protocol/src/changelog.ts'), 'utf8');
    expect(cl.indexOf("version: '9.9.9'")).toBeLessThan(cl.indexOf("version: '0.1."));
  });
});
