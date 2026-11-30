import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNTS } from '@idx/protocol/config';
import { classifyClaudeFolder, claudeSignInName } from '@idx/protocol/config-claude-signins';
import { buildAccountEnv } from '../src/accounts/account-env.js';
import { plainSlotPath, scanClaudeSignIns, validateSlot } from '../src/accounts/claude-signins.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

const probe = vi.hoisted(() => ({ calls: [] as Array<{ profileEnv: Record<string, string>; envUnset?: string[] }> }));
vi.mock('@idx/adapter-claude', async (orig) => ({
  ...(await orig<typeof import('@idx/adapter-claude')>()),
  probeClaudeUsage: async (i: { profileEnv: Record<string, string>; envUnset?: string[] }) => { probe.calls.push(i); return { windows: [] }; },
}));
const { defaultUsageReader } = await import('../src/drivers.js');

/** IDX-1340: a Claude sign-in that shares the default folder and has its own Keychain slot (CLAUDE_SECURESTORAGE_CONFIG_DIR). */

const SLOT = ACCOUNTS.env.claudeSecureStorage;
let env: TestEnv;
afterEach(() => env?.cleanup());

function homeWith(dirs: Record<string, string[]>): string {
  const home = join(env.deps.paths.root, 'home');
  mkdirSync(home, { recursive: true });
  for (const [d, names] of Object.entries(dirs)) {
    mkdirSync(join(home, d), { recursive: true });
    for (const n of names) {
      if (n.endsWith('/')) mkdirSync(join(home, d, n), { recursive: true });
      else writeFileSync(join(home, d, n), 'SECRET-DO-NOT-READ');
    }
  }
  return home;
}

describe('claude-keychain launch env', () => {
  it('sets the Keychain slot and keeps the default Claude folder; the default account sets neither', () => {
    const k = buildAccountEnv({ id: 'w', kind: 'claude-keychain', config: { secureStorageDir: '/Users/x/.claude-work' }, dataRoot: '/d' });
    expect(k.env[SLOT]).toBe('/Users/x/.claude-work');
    expect(k.env[ACCOUNTS.env.claudeConfigDir]).toBeUndefined();
    expect(k.unset).not.toContain(ACCOUNTS.env.claudeConfigDir);
    expect(k.unset).not.toContain(SLOT);
    expect(k.unset).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']));
    const d = buildAccountEnv({ id: 'personal', kind: 'claude-default', config: {}, dataRoot: '/d' });
    expect(d.env[SLOT]).toBeUndefined();
    expect(d.env[ACCOUNTS.env.claudeConfigDir]).toBeUndefined();
  });

  it('the agent start, the check and the usage reader all get the slot through resolveLaunch; the default account does not', async () => {
    env = makeTestEnv();
    const home = homeWith({ '.claude-work': [] });
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps), { home, env: {} });
    const p = await profiles.create('claude-keychain', 'Work', { secureStorageDir: '~/.claude-work' });
    expect(p.config?.secureStorageDir).toBe(join(home, '.claude-work'));
    expect(p.folder).toBeUndefined();
    expect((await profiles.resolveLaunch(p.id)).env[SLOT]).toBe(join(home, '.claude-work'));
    expect((await profiles.resolveLaunch('personal')).env[SLOT]).toBeUndefined();
    const read = defaultUsageReader({}, { ensureClaude: async () => '/bin/claude', cwd: env.deps.paths.root, resolveLaunch: (id) => profiles.resolveLaunch(id) })!;
    probe.calls.length = 0;
    await read(p.id);
    await read('personal');
    expect(probe.calls[0]!.profileEnv[SLOT]).toBe(join(home, '.claude-work'));
    expect(probe.calls[1]!.profileEnv[SLOT]).toBeUndefined();
  });

  it('refuses the default folder, a missing folder and a slot another account uses', async () => {
    env = makeTestEnv();
    const home = homeWith({ '.claude': ['projects/', 'settings.json'], '.claude-work': [] });
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps), { home, env: {} });
    await expect(profiles.create('claude-keychain', 'A', { secureStorageDir: '~/.claude' })).rejects.toThrow(/your own Claude folder|Claude folder of its own/);
    await expect(profiles.create('claude-keychain', 'B', { secureStorageDir: '~/.claude-nope' })).rejects.toThrow(/no folder/);
    await expect(profiles.create('claude-keychain', 'C', {})).rejects.toThrow(/Keychain slot/);
    await profiles.create('claude-keychain', 'Work', { secureStorageDir: '~/.claude-work' });
    await expect(profiles.create('claude-keychain', 'Again', { secureStorageDir: '~/.claude-work/' })).rejects.toThrow(/Work already uses this/);
  });
});

describe('finding sign-ins on this Mac', () => {
  it('lists slot and config folders by names only and never opens a file', async () => {
    env = makeTestEnv();
    const home = homeWith({
      '.claude-work': [], '.claude-old': ['.login'], '.claude-team': ['projects/', '.claude.json'],
      '.claude-mem': ['settings.json', 'db.sqlite'], '.claude': ['projects/'], 'claude-x': [], '.claudex': [],
    });
    writeFileSync(join(home, '.claude-file'), 'x');
    chmodSync(join(home, '.claude-old', '.login'), 0o000); // unreadable: the scan still works, so it never reads it
    const found = await scanClaudeSignIns({ home, used: [{ label: 'Old', path: join(home, '.claude-old') }] });
    // The module has no way to read a file: it imports only readdir and lstat.
    const src = readFileSync(new URL('../src/accounts/claude-signins.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/readFile|createReadStream|\bopen\(|readFileSync/);
    expect(found).toEqual([
      { path: join(home, '.claude-old'), name: 'old', kind: 'slot', usedBy: 'Old' },
      { path: join(home, '.claude-team'), name: 'team', kind: 'config' },
      { path: join(home, '.claude-work'), name: 'work', kind: 'slot' },
    ]);
  });

  it('uses only list and lstat through the fs it is given', async () => {
    const seen: string[] = [];
    const fs = {
      list: async (d: string) => { seen.push(`list ${d}`); return d === '/h' ? ['.claude-work', '.claude-link'] : []; },
      kindOf: async (p: string) => { seen.push(`kind ${p}`); return p.endsWith('link') ? 'link' as const : 'dir' as const; },
    };
    expect(await scanClaudeSignIns({ home: '/h', used: [], fs })).toEqual([{ path: '/h/.claude-work', name: 'work', kind: 'slot' }]);
    expect(seen).toEqual(['list /h', 'kind /h/.claude-work', 'list /h/.claude-work', 'kind /h/.claude-link']);
  });

  it('checks a typed slot folder: plain path, exists, looks like a slot, not the default, not taken', async () => {
    env = makeTestEnv();
    const home = homeWith({ '.claude-work': [], '.claude-team': ['projects/', 'settings.json'], '.claude-misc': ['notes.txt'] });
    const v = (typed: string, used: Array<{ label: string; path: string }> = []) => validateSlot({ typed, home, defaultConfigDir: join(home, '.claude'), used });
    const ok = await v('~/.claude-work/');
    expect(ok).toMatchObject({ ok: true, path: join(home, '.claude-work') });
    expect((await v('~/.claude-team')).ok).toBe(false);
    expect((await v('~/.claude-misc')).checks.find((c) => c.id === 'looks')?.state).toBe('warn');
    expect((await v('~/.claude-none')).ok).toBe(false);
    expect((await v('~/x/../.claude-work')).ok).toBe(false);
    expect((await v('~/.claude')).ok).toBe(false);
    expect((await v('~/.claude-work', [{ label: 'Work', path: join(home, '.claude-work') }])).checks.find((c) => c.id === 'free')?.state).toBe('block');
    expect(plainSlotPath('~/.claude-work/', '/Users/x')).toBe('/Users/x/.claude-work');
  });

  it('classifies folders conservatively', () => {
    const f = (name: string, dir = false) => ({ name, dir });
    expect(classifyClaudeFolder([])).toBe('slot');
    expect(classifyClaudeFolder([f('.login'), f('.DS_Store')])).toBe('slot');
    expect(classifyClaudeFolder([f('.a'), f('.b'), f('.c')])).toBeNull();
    expect(classifyClaudeFolder([f('.cache', true)])).toBeNull();
    expect(classifyClaudeFolder([f('projects', true), f('settings.json')])).toBe('config');
    expect(classifyClaudeFolder([f('settings.json')])).toBeNull();
    expect(claudeSignInName('.claude-work')).toBe('work');
    expect(claudeSignInName('.claude.json')).toBeNull();
    expect(claudeSignInName('.claude-')).toBeNull();
  });
});
