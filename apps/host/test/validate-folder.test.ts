import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** Ticket 281: the checks for "Use an existing folder". Fixture copies of folders only; nothing real. */
let t: TestEnv | null = null;
afterEach(() => { t?.cleanup(); t = null; });

function setup() {
  t = makeTestEnv();
  const home = join(t.root, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  mkdirSync(join(home, '.gemini'), { recursive: true });
  const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { home, env: {} });
  return { profiles, home };
}
const byId = (v: { checks: Array<{ id: string; state: string; text: string }> }, id: string) => v.checks.find((c) => c.id === id);

describe('validateFolder (Claude)', () => {
  it('a missing path and a file are blocked in words', async () => {
    const { profiles, home } = setup();
    const missing = await profiles.validateFolder('claude', join(home, 'nope'));
    expect(missing.ok).toBe(false);
    expect(byId(missing, 'exists')).toMatchObject({ state: 'block', text: expect.stringContaining('does not exist') });
    writeFileSync(join(home, 'afile'), 'x');
    expect(byId(await profiles.validateFolder('claude', join(home, 'afile')), 'exists')?.text).toMatch(/file, not a folder/);
  });

  it('a folder that looks like a Claude Code one passes; an empty one is allowed; some other folder is a warning, not a block', async () => {
    const { profiles, home } = setup();
    const work = join(home, '.claude-work');
    mkdirSync(join(work, 'projects'), { recursive: true });
    const ok = await profiles.validateFolder('claude', work);
    expect(ok).toMatchObject({ ok: true });
    expect(byId(ok, 'looks')).toMatchObject({ state: 'ok', text: expect.stringContaining('Claude Code folder') });
    const empty = join(home, 'empty');
    mkdirSync(empty);
    expect(byId(await profiles.validateFolder('claude', empty), 'looks')?.text).toMatch(/Empty folder/);
    const other = join(home, 'photos');
    mkdirSync(other);
    writeFileSync(join(other, 'a.jpg'), '');
    const warn = await profiles.validateFolder('claude', other);
    expect(warn.ok).toBe(true);
    expect(byId(warn, 'looks')?.state).toBe('warn');
  });

  it('the default setup, anything inside it, and anything holding it are blocked', async () => {
    const { profiles, home } = setup();
    expect(byId(await profiles.validateFolder('claude', join(home, '.claude')), 'free')?.text).toMatch(/already used by "Personal"/);
    mkdirSync(join(home, '.claude', 'projects'));
    expect(byId(await profiles.validateFolder('claude', join(home, '.claude', 'projects')), 'free')?.text).toMatch(/your default setup/);
    expect((await profiles.validateFolder('claude', home)).ok).toBe(false);
    expect((await profiles.validateFolder('claude', '~/.claude/')).ok).toBe(false);
  });

  it('a folder another account here uses is blocked, naming it; editing that account itself is fine', async () => {
    const { profiles, home } = setup();
    const f = join(home, '.claude-a');
    mkdirSync(f);
    const a = await profiles.create('claude-subscription', 'Alpha', { configDir: f });
    expect(byId(await profiles.validateFolder('claude', f), 'free')?.text).toContain('Alpha');
    expect((await profiles.validateFolder('claude', f, a.id)).ok).toBe(true);
    mkdirSync(join(f, 'child'));
    expect(byId(await profiles.validateFolder('claude', join(f, 'child')), 'free')?.text).toMatch(/inside, or holds, the folder of "Alpha"/);
  });

  it('a fresh lock file is a warning that allows; nothing is written into the folder by checking it', async () => {
    const { profiles, home } = setup();
    const f = join(home, '.claude-busy');
    mkdirSync(f);
    writeFileSync(join(f, '.claude.json.lock'), '');
    const before = readdirSync(f);
    const v = await profiles.validateFolder('claude', f);
    expect(v.ok).toBe(true);
    expect(byId(v, 'in-use')).toMatchObject({ state: 'warn' });
    expect(readdirSync(f)).toEqual(before);
  });

  it('a folder named by a symlink is judged by where it really is', async () => {
    const { profiles, home } = setup();
    const { symlinkSync } = await import('node:fs');
    symlinkSync(join(home, '.claude'), join(home, 'sneaky'));
    expect((await profiles.validateFolder('claude', join(home, 'sneaky'))).ok).toBe(false);
  });
});

describe('validateFolder across both CLIs (independent refute findings)', () => {
  it('a Claude account cannot take the Gemini default setup or a Gemini account\'s folder, and the other way round', async () => {
    const { profiles, home } = setup();
    const g = join(home, 'gem-acct');
    mkdirSync(join(g, '.gemini'), { recursive: true });
    await profiles.create('gemini-google', 'Gem', { geminiHome: g });
    expect((await profiles.validateFolder('claude', join(home, '.gemini'))).ok).toBe(false);
    expect((await profiles.validateFolder('claude', g)).ok).toBe(false);
    expect((await profiles.validateFolder('gemini', join(home, '.claude'))).ok).toBe(false);
    const c = join(home, '.claude-c');
    mkdirSync(c);
    await profiles.create('claude-subscription', 'Cl', { configDir: c });
    expect((await profiles.validateFolder('gemini', c)).ok).toBe(false);
  });

  it('a path with `..` is refused as typed', async () => {
    const { profiles, home } = setup();
    const v = await profiles.validateFolder('claude', `${join(home, '.claude-x')}/../.claude`);
    expect(v.ok).toBe(false);
    expect(byId(v, 'plain')?.text).toMatch(/without '\.\.'/);
  });
});

describe('validateFolder (Gemini)', () => {
  it('looks for .gemini inside; the default home is blocked; anywhere else in the home is allowed', async () => {
    const { profiles, home } = setup();
    const g = join(home, 'gemini-work');
    mkdirSync(join(g, '.gemini'), { recursive: true });
    const v = await profiles.validateFolder('gemini', g);
    expect(v.ok).toBe(true);
    expect(byId(v, 'looks')?.text).toMatch(/Gemini home/);
    expect((await profiles.validateFolder('gemini', home)).ok).toBe(false);
  });
});

describe('create and update use the same checks', () => {
  it('a missing folder cannot be added; a valid one is recorded as adopted', async () => {
    const { profiles, home } = setup();
    await expect(profiles.create('claude-subscription', 'X', { configDir: join(home, 'nope') })).rejects.toThrow(/does not exist/);
    const f = join(home, '.claude-ok');
    mkdirSync(f);
    expect(await profiles.create('claude-subscription', 'Y', { configDir: f })).toMatchObject({ folder: f, folderOrigin: 'adopted' });
    expect(readdirSync(f)).toEqual([]); // adopted: nothing written into it
  });
});
