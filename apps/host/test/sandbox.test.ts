import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isSandboxPath, moveDir, quickChatFolderName, sandboxSlug, uniqueChildPath, type MoveOps } from '../src/projects/sandbox.js';

describe('sandboxSlug', () => {
  it('sanitises like Yantra but lowercases and trims separators', () => {
    expect(sandboxSlug('My Project/with:special&chars!')).toBe('my-project-with-special-chars');
    expect(sandboxSlug('  keep.dots_and-dashes ')).toBe('keep.dots_and-dashes');
  });
  it('cannot escape the sandbox root', () => {
    expect(sandboxSlug('../../etc')).toBe('etc');
    expect(sandboxSlug('...')).toBe('sandbox');
  });
  it('caps length', () => {
    expect(sandboxSlug('a'.repeat(200))).toHaveLength(60);
  });
});

describe('isSandboxPath', () => {
  const root = '/Users/me/Library/Application Support/IDX/sandboxes';
  it('matches children case-insensitively (APFS)', () => {
    expect(isSandboxPath(`${root}/demo`, root)).toBe(true);
    expect(isSandboxPath(`${root.toUpperCase()}/DEMO`, root)).toBe(true);
  });
  it('rejects the root itself, siblings sharing a prefix, and outside paths', () => {
    expect(isSandboxPath(root, root)).toBe(false);
    expect(isSandboxPath(`${root}/`, root)).toBe(false);
    expect(isSandboxPath(`${root}-other/demo`, root)).toBe(false);
    expect(isSandboxPath('/Users/me/code/demo', root)).toBe(false);
  });
});

describe('uniqueChildPath', () => {
  it('appends -2, -3 on collision', () => {
    const taken = new Set(['/r/demo', '/r/demo-2']);
    expect(uniqueChildPath('/r', 'demo', (p) => taken.has(p))).toBe('/r/demo-3');
    expect(uniqueChildPath('/r', 'fresh', () => false)).toBe('/r/fresh');
  });
});

describe('moveDir', () => {
  it('renames on the same volume', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-move-')));
    mkdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'a', 'f.txt'), 'x');
    await moveDir(join(dir, 'a'), join(dir, 'b'));
    expect(existsSync(join(dir, 'b', 'f.txt'))).toBe(true);
    expect(existsSync(join(dir, 'a'))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it('falls back to copy + remove across volumes (EXDEV)', async () => {
    const ops: MoveOps = {
      rename: vi.fn(async () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); }),
      cp: vi.fn(async () => undefined),
      rm: vi.fn(async () => undefined),
    };
    await moveDir('/src', '/dest', ops);
    expect(ops.cp).toHaveBeenCalledWith('/src', '/dest', { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    expect(ops.rm).toHaveBeenCalledWith('/src', { recursive: true, force: true });
  });

  it('rethrows other rename errors without copying', async () => {
    const ops: MoveOps = {
      rename: vi.fn(async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }),
      cp: vi.fn(async () => undefined),
      rm: vi.fn(async () => undefined),
    };
    await expect(moveDir('/src', '/dest', ops)).rejects.toThrow('denied');
    expect(ops.cp).not.toHaveBeenCalled();
  });
});

describe('quickChatFolderName (IDX-61)', () => {
  const day = new Date(2026, 9, 13, 2, 30); // local time
  const fixed = () => 0; // first letter of the id alphabet every time
  it('is <local date>-<first words>-<short id>', () => {
    expect(quickChatFolderName('Fix the login redirect on Safari please now', day, fixed)).toBe('2026-10-13-fix-the-login-redirect-on-aaaaaa');
  });
  it('keeps only folder-safe characters and caps the slug', () => {
    const name = quickChatFolderName('Créer   une API: /users?id=1 & résumé!!!', day, fixed);
    expect(name).toMatch(/^2026-10-13-[a-z0-9-]+-aaaaaa$/);
    expect(name).toBe('2026-10-13-creer-une-api-users-id-1-aaaaaa');
    const long = quickChatFolderName('Supercalifragilisticexpialidocious antidisestablishmentarianism words', day, fixed);
    expect(long.length).toBeLessThanOrEqual('2026-10-13-'.length + 40 + '-aaaaaa'.length);
    expect(long).not.toMatch(/--/);
  });
  it('falls back to "chat" when the prompt has no usable words', () => {
    expect(quickChatFolderName('🙂 ??? ', day, fixed)).toBe('2026-10-13-chat-aaaaaa');
  });
});
