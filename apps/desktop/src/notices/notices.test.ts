import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collectNotices, licenseOf, normaliseRepository, portableNotices, resolvePackageDir, serialiseNotices, type NoticesFile } from './collect';
import { NOTICES_EXTRA, NOTICES_ROOTS, NOTICES_VENDORED } from './roots';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '../..');
const committed = JSON.parse(readFileSync(join(desktop, 'src/notices/third-party-notices.json'), 'utf8')) as NoticesFile;

describe('third-party notices (IDX-33)', () => {
  it('is non-empty and every entry has a name, version and licence', () => {
    expect(committed.packages.length).toBeGreaterThan(100);
    for (const p of committed.packages) {
      expect(p.name, JSON.stringify(p)).not.toBe('');
      expect(p.version, p.name).not.toBe('');
      expect(p.license.trim(), `${p.name} has no licence`).not.toBe('');
    }
  });
  it('matches the installed production tree (run `pnpm build` or `pnpm --filter @idx/desktop notices` after a dependency change)', () => {
    const fresh = collectNotices({ roots: NOTICES_ROOTS.map((r) => join(desktop, r)), extra: [...NOTICES_EXTRA], vendored: NOTICES_VENDORED.map((v) => ({ ...v, dir: join(desktop, v.dir) })) });
    expect(serialiseNotices(portableNotices(fresh))).toBe(serialiseNotices(portableNotices(committed)));
  });
  it('IDX-670: lists the bundled New look fonts with their SIL OFL 1.1 text verbatim', () => {
    for (const name of ['Inter (font)', 'JetBrains Mono (font)']) {
      const e = committed.packages.find((p) => p.name === name);
      expect(e, name).toBeDefined();
      expect(e!.license).toBe('OFL-1.1');
      expect(e!.licenseText).toContain('SIL OPEN FONT LICENSE Version 1.1');
    }
  });
  it('ships the macOS arm64 native packages and no other platform\'s', () => {
    const platforms = committed.packages.filter((p) => p.platform).map((p) => `${p.name} ${p.platform}`);
    expect(platforms).toContain('@anthropic-ai/claude-agent-sdk-darwin-arm64 darwin-arm64');
    expect(platforms.filter((p) => !p.endsWith(' darwin-arm64'))).toEqual([]);
  });
  it('carries the Claude Agent SDK notice verbatim from its package and marks it proprietary', () => {
    const sdkDir = resolvePackageDir(join(desktop, '../../packages/adapter-claude'), '@anthropic-ai/claude-agent-sdk');
    expect(sdkDir).not.toBeNull();
    const text = readFileSync(join(sdkDir!, 'LICENSE.md'), 'utf8').trim();
    const sdk = committed.packages.find((p) => p.name === '@anthropic-ai/claude-agent-sdk');
    expect(sdk?.license).toBe('Proprietary');
    expect(sdk?.licenseText).toBe(text);
  });
  it('lists the Electron runtime and the renderer bundle, never dev tools or workspace packages', () => {
    const names = new Set(committed.packages.map((p) => p.name));
    for (const n of ['electron', 'react', 'better-sqlite3', 'electron-updater']) expect(names.has(n), n).toBe(true);
    for (const n of ['vitest', 'typescript', 'electron-builder', 'vite']) expect(names.has(n), n).toBe(false);
    expect([...names].filter((n) => n.startsWith('@idx/'))).toEqual([]);
  });
  it('normalises repositories and licence fields', () => {
    expect(normaliseRepository({ repository: 'git+https://github.com/a/b.git' })).toBe('https://github.com/a/b');
    expect(normaliseRepository({ repository: 'a/b' })).toBe('https://github.com/a/b');
    expect(normaliseRepository({ repository: { url: 'git://github.com/a/b.git' } })).toBe('https://github.com/a/b');
    expect(normaliseRepository({ homepage: 'https://x.dev' })).toBe('https://x.dev');
    expect(licenseOf({ license: 'SEE LICENSE IN README.md' }, '© Co. All rights reserved.')).toBe('Proprietary');
    expect(licenseOf({ license: 'SEE LICENSE IN LICENSE' }, 'Permission is granted')).toBe('Custom');
    expect(licenseOf({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }, '')).toBe('MIT OR Apache-2.0');
    expect(licenseOf({ name: 'khroma', license: '' }, 'The MIT License (MIT)')).toBe('MIT');
    expect(committed.packages.find((p) => p.name === 'khroma')?.license).toBe('MIT');
  });
});
