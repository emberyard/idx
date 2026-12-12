import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_KIND_INFO, ANTIGRAVITY } from '@idx/protocol/config';
import { backendById, agyBackend, AGY_MODE, resolveGeminiBackend } from '@idx/adapter-gemini';
import { buildAccountEnv } from '../src/accounts/account-env.js';
import { AccountService, childEnv, type EnvRun } from '../src/accounts/account-service.js';
import { agyChatAllowed, isAntigravityAccount } from '../src/gemini/gemini-cli-service.js';
import { accountLoginLine, withAccountEnv } from '../src/terminal/launch-plan.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// IDX-275: Antigravity (agy) is hosted ONLY as a terminal the user types into. These tests pin that boundary.
const ROOT = '/data/IDX';
const env = (id: string, kind: 'antigravity-default' | 'antigravity-google', config = {}) => buildAccountEnv({ id, kind, config, dataRoot: ROOT });

describe('Antigravity account env', () => {
  it('two Google accounts get different, separate HOME folders (and neither is the real HOME)', () => {
    const a = env('acc-a', 'antigravity-google');
    const b = env('acc-b', 'antigravity-google');
    expect(a.env.HOME).toBe(`${ROOT}/accounts/acc-a/${ANTIGRAVITY.homeName}`);
    expect(b.env.HOME).toBe(`${ROOT}/accounts/acc-b/${ANTIGRAVITY.homeName}`);
    expect(a.env.HOME).not.toBe(b.env.HOME);
    expect(a.env[ANTIGRAVITY.agentEnv]).toBe(ANTIGRAVITY.agentValue);
    // Only a home and a routing marker: no key, no token, no model, no flag.
    expect(Object.keys(a.env).sort()).toEqual(['HOME', 'IDX_AGENT']);
  });

  it('one Google account can be both a Gemini CLI account and an Antigravity account: separate folders', () => {
    const gem = buildAccountEnv({ id: 'same-person', kind: 'gemini-google', config: {}, dataRoot: ROOT });
    const agy = env('same-person-agy', 'antigravity-google');
    expect(gem.env.GEMINI_CLI_HOME).toBe(`${ROOT}/accounts/same-person/gemini-home`);
    expect(agy.env.HOME).toBe(`${ROOT}/accounts/same-person-agy/${ANTIGRAVITY.homeName}`);
    expect(agy.env.HOME).not.toContain('gemini-home');
    expect(gem.env.HOME).toBeUndefined();
    expect(agy.env.GEMINI_CLI_HOME).toBeUndefined();
  });

  it('the built-in "your setup" account changes nothing except the routing marker; a shell ADC switch cannot reach a personal login', () => {
    expect(env('antigravity', 'antigravity-default')).toEqual({ env: { IDX_AGENT: 'antigravity' }, unset: [] });
    expect(env('x', 'antigravity-google').unset).toEqual(['AGY_ADC_AUTH']);
  });

  it('IDX-1705: chat view by default for an Antigravity account; a stored Off keeps the terminal; business and ADC always chat', () => {
    expect(isAntigravityAccount({ IDX_AGENT: 'antigravity' })).toBe(true);
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity' })).toBe(true);
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity', IDX_AGY_PERSONAL_CHAT_OFF: 'off' })).toBe(false);
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity', IDX_AGY_ACCOUNT: 'business', IDX_AGY_PERSONAL_CHAT_OFF: 'off' })).toBe(true);
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity', AGY_ADC_AUTH: 'true' })).toBe(true);
    // A plain Gemini profile (not an Antigravity account) never gets agy by this default.
    expect(agyChatAllowed({})).toBe(false);
  });

  it('is a consumer or Workspace Google account: both kinds are labels only, not metered, and never an API key', () => {
    for (const k of ['antigravity-default', 'antigravity-google'] as const) {
      expect(ACCOUNT_KIND_INFO[k]).toMatchObject({ agent: 'antigravity', provider: 'gemini', metered: false });
    }
  });

  it('the launch line puts HOME on the agy command only (env(1)), so the login shell keeps the real HOME and PATH', () => {
    const e = env('acc-a', 'antigravity-google');
    const line = withAccountEnv("exec command 'agy'", e.unset, e.env);
    expect(line).toBe(`exec command '/usr/bin/env' '-u' 'AGY_ADC_AUTH' 'HOME=${e.env.HOME}' 'IDX_AGENT=antigravity' 'agy'`);
    expect(childEnv({ HOME: '/Users/real', AGY_ADC_AUTH: 'true', PATH: '/bin' }, e)).toMatchObject({ HOME: e.env.HOME, PATH: '/bin' });
    expect(childEnv({ AGY_ADC_AUTH: 'true' }, e).AGY_ADC_AUTH).toBeUndefined();
  });
});

describe('no automation: the terminal launch can never carry -p / stream-json, and nothing rotates accounts', () => {
  const FORBIDDEN = ['-p', '--print', '--prompt', '--prompt-interactive', '-i', '--output-format', '--input-format', 'stream-json', '--json-schema', '--remote-control'];
  it('agyBackend.launch has none of the headless or driving flags, for every mode, with and without a resume id', () => {
    for (const mode of Object.keys(AGY_MODE) as Array<keyof typeof AGY_MODE>) {
      for (const resumeId of [undefined, '11111111-2222-3333-4444-555555555555']) {
        const l = agyBackend.launch({ newId: () => '11111111-2222-3333-4444-555555555555', mode, ...(resumeId ? { resumeId } : {}) });
        expect(l.file).toBe('agy');
        for (const f of FORBIDDEN) expect(l.args).not.toContain(f);
        expect(l.args.join(' ')).not.toMatch(/stream-json|--print|--prompt/);
      }
    }
    expect(backendById('agy').prompts).toEqual({ needsYou: [], working: [], idlePrompt: [] }); // no screen text is read
  });

  it('an Antigravity account always resolves to agy, even when the shell exports a Gemini key; no agy is a plain error', async () => {
    const which = async (bin: string) => (bin === 'agy' || bin === 'gemini' ? `/bin/${bin}` : null);
    expect((await resolveGeminiBackend({ IDX_AGENT: 'antigravity', GEMINI_API_KEY: 'k' }, which)).id).toBe('agy');
    await expect(resolveGeminiBackend({ IDX_AGENT: 'antigravity' }, async () => null)).rejects.toThrow();
  });

  it('the sign-in launch is agy with no arguments (its own login, never automated)', async () => {
    const t = makeTestEnv();
    try {
      const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps));
      const a = await profiles.create('antigravity-google', 'Pro one');
      const accounts = new AccountService({ profiles, now: t.deps.now, claudePath: async () => '/x', geminiPath: async () => '/x', agyPath: async () => '/bin/agy', home: join(t.root, 'home'), env: {} });
      const l = await accounts.login(a.id);
      expect(l.file).toBe('/bin/agy');
      expect(l.args).toEqual([]);
      expect(l.assign).toEqual({ HOME: a.folder, IDX_AGENT: 'antigravity' });
      expect(accountLoginLine(l)).toContain('/bin/agy');
      await expect(accounts.login(a.id, true)).rejects.toThrow(/inside agy/);
    } finally { t.cleanup(); }
  });

  it('the Antigravity paths contain no driving flags and no rotation code (static scan of the terminal path sources)', () => {
    const src = (rel: string) => readFileSync(join(__dirname, '..', '..', '..', rel), 'utf8');
    const terminalPath = ['packages/adapter-gemini/src/backends.ts', 'packages/adapter-gemini/src/gemini-driver.ts', 'packages/adapter-gemini/src/resolve-backend.ts',
      'apps/host/src/accounts/account-env.ts', 'apps/host/src/accounts/account-service.ts', 'apps/host/src/terminal/launch-plan.ts', 'apps/host/src/profiles/profile-service.ts'];
    for (const f of terminalPath) {
      const code = src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/stream-json|--output-format|--input-format|['"]--print['"]|['"]-p['"]/);
      expect(code, f).not.toMatch(/rotat|autoSwitch|switchOnLimit|failover/i);
    }
    // The Antigravity UI never sends a prompt or a key to agy.
    const ui = src('apps/renderer/src/antigravity/AntigravityChat.tsx');
    expect(ui).not.toMatch(/session\.send|terminal\.write/);
  });
});

describe('Antigravity account folder, status and sign-in (local only)', () => {
  let t: TestEnv | undefined;
  afterEach(() => { t?.cleanup(); t = undefined; });
  const setup = async () => {
    t = makeTestEnv();
    const home = join(t.root, 'home');
    for (const d of ['.ssh', '.config', '.gemini/config', '.gemini/antigravity-cli', 'Library/Keychains']) mkdirSync(join(home, d), { recursive: true });
    writeFileSync(join(home, '.gitconfig'), '[user]\n');
    writeFileSync(join(home, '.gemini/antigravity-cli/antigravity-oauth-token'), 'REAL-TOKEN-NEVER-COPIED');
    const ran: string[] = [];
    const run: EnvRun = async (file) => { ran.push(file); return { code: 0, stdout: '', timedOut: false }; };
    let accounts: AccountService | null = null;
    const profiles = new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: (a) => accounts!.prepareFolder(a) });
    accounts = new AccountService({ profiles, now: t.deps.now, claudePath: async () => '/x', geminiPath: async () => '/x', agyPath: async () => '/bin/agy', home, env: {}, run });
    return { home, ran, profiles, accounts };
  };

  it('the account HOME links git/ssh/config/skills, never the login, the conversations or the Keychain; the real HOME is untouched', async () => {
    const { home, profiles } = await setup();
    const a = await profiles.create('antigravity-google', 'Pro one');
    const f = a.folder!;
    expect(f).toBe(join(t!.root, 'accounts', a.id, ANTIGRAVITY.homeName));
    expect(readlinkSync(join(f, '.gitconfig'))).toBe(join(home, '.gitconfig'));
    expect(readlinkSync(join(f, '.ssh'))).toBe(join(home, '.ssh'));
    expect(readlinkSync(join(f, '.gemini/config'))).toBe(join(home, '.gemini/config'));
    expect(existsSync(join(f, '.gemini/antigravity-cli'))).toBe(false); // its own login and conversations start empty
    expect(existsSync(join(f, 'Library'))).toBe(false); // the shared Keychain stays out of reach
    expect(readFileSync(join(home, '.gemini/antigravity-cli/antigravity-oauth-token'), 'utf8')).toBe('REAL-TOKEN-NEVER-COPIED');
    expect(lstatSync(f).mode & 0o777).toBe(0o700);
  });

  it('Check never runs agy or touches the network; "signed in" only when this account\'s own folder holds a saved login', async () => {
    const { ran, profiles, accounts } = await setup();
    const a = await profiles.create('antigravity-google', 'Pro one', { googleEmail: 'me@example.com', googleAccountType: 'workspace' });
    let st = await accounts.status(a.id);
    expect(st.state).toBe('unknown');
    expect(st.detail).toBe(ANTIGRAVITY.copy.noSignInFile);
    expect(st.details).toMatchObject({ plan: 'Workspace', email: 'me@example.com' });
    const tokenDir = join(a.folder!, '.gemini/antigravity-cli');
    mkdirSync(tokenDir, { recursive: true });
    writeFileSync(join(tokenDir, 'antigravity-oauth-token'), '');
    expect((await accounts.status(a.id)).state).toBe('unknown'); // an empty file is not a sign-in
    writeFileSync(join(tokenDir, 'antigravity-oauth-token'), 'x');
    st = await accounts.status(a.id);
    expect(st).toMatchObject({ state: 'signed-in', detail: ANTIGRAVITY.copy.signedInFolder });
    // The built-in account cannot be checked without running agy: it says so instead of guessing.
    expect(await accounts.status('antigravity')).toMatchObject({ state: 'unknown', detail: ANTIGRAVITY.copy.unknownCheck });
    expect(ran).toEqual([]); // no process was started by any Check
  });

  it('the built-in Antigravity account cannot be added again or removed; deleting an added one moves its chats to it, not to Gemini', async () => {
    const { profiles } = await setup();
    await expect(profiles.create('antigravity-default', 'x')).rejects.toThrow(/built in/);
    expect(() => profiles.delete('antigravity')).toThrow(/cannot be removed/);
    const a = await profiles.create('antigravity-google', 'Pro one');
    profiles.delete(a.id);
    expect(profiles.list().map((p) => p.id)).toContain('antigravity');
  });

  it('a Gemini CLI account and an Antigravity account may be the same Google login under two names, in two folders', async () => {
    const { profiles } = await setup();
    const g = await profiles.create('gemini-google', 'rahul@work.example (Gemini CLI)');
    const a = await profiles.create('antigravity-google', 'rahul@work.example (Antigravity)', { googleEmail: 'rahul@work.example', googleAccountType: 'workspace' });
    expect(g.folder).not.toBe(a.folder);
    await expect(profiles.create('antigravity-google', 'x', { googleAccountType: 'enterprise' })).rejects.toThrow(/googleAccountType/);
  });
});

describe('Antigravity chats in the session service', () => {
  let s: SessionEnv | undefined;
  afterEach(() => { s?.cleanup(); s = undefined; });

  it('has a folder-and-time title (IDX never reads the terminal), is never idle-stopped, never eager-resumed, and never moved to another account', async () => {
    s = makeSessionEnv({ gemini: true });
    const a = await s.profiles.create('antigravity-google', 'Pro one');
    const b = await s.profiles.create('antigravity-google', 'Pro two');
    await s.profiles.setEnv(a.id, 'IDX_AGY_PERSONAL_CHAT_OFF', 'off'); // IDX-1705: the chat view is the default; this is the terminal choice
    const chat = await s.sessions.create({ projectId: s.projectId, profileId: a.id, kind: 'gemini', permissionMode: 'ask' });
    expect(chat.title).toMatch(/· Antigravity \d\d:\d\d$/);
    expect(s.sessions.liveChats().find((c) => c.id === chat.id)?.busy).toBe('Antigravity is open in a terminal');
    expect(s.sessions.resumeOrder(10).map((x) => x.id)).not.toContain(chat.id);
    await expect(s.sessions.setAccount(chat.id, b.id)).rejects.toThrow(/stays on its account/);
    await expect(s.sessions.setAccount(chat.id, 'gemini')).rejects.toThrow(/stays on its account/);
  });
});

describe('IDX-1230: the chat view switch', () => {
  it('IDX-1705: is on by default and per account: only a stored Off opens the terminal', () => {
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity' })).toBe(true);
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity', IDX_AGY_PERSONAL_CHAT: 'on' })).toBe(true);
    expect(agyChatAllowed({ IDX_AGENT: 'antigravity', IDX_AGY_PERSONAL_CHAT_OFF: 'off' })).toBe(false);
  });

  it('IDX-1705: a new Antigravity account opens in the chat view by default; a stored Off stays terminal', async () => {
    const s = makeSessionEnv({ gemini: true });
    try {
      const a = await s.profiles.create('antigravity-google', 'Pro one');
      const dflt = await s.sessions.create({ projectId: s.projectId, profileId: a.id, kind: 'gemini', permissionMode: 'ask' });
      // The chat really started (it is live) and is not the terminal one.
      const live = s.sessions.liveChats().find((c) => c.id === dflt.id);
      expect(live).toBeDefined();
      expect(live?.busy).not.toBe('Antigravity is open in a terminal');
      await s.profiles.setEnv(a.id, 'IDX_AGY_PERSONAL_CHAT_OFF', 'off');
      const off = await s.sessions.create({ projectId: s.projectId, profileId: a.id, kind: 'gemini', permissionMode: 'ask' });
      expect(s.sessions.liveChats().find((c) => c.id === off.id)?.busy).toBe('Antigravity is open in a terminal');
    } finally { s.cleanup(); }
  });

  it('switch on: a chat that waits on an approval keeps it, and the account reports it so the switch cannot be turned off under it', async () => {
    const s = makeSessionEnv({ gemini: true });
    try {
      const a = await s.profiles.create('antigravity-google', 'Pro one');
      expect(s.sessions.waitingOnAccount(a.id)).toBe(false);
      const chat = await s.sessions.create({ projectId: s.projectId, profileId: a.id, kind: 'gemini', permissionMode: 'ask' });
      s.lastDriver().requestPermission({ id: 'p1', tool: 'Bash', input: { command: 'rm -rf build' } });
      await new Promise((r) => setTimeout(r, 20));
      expect(s.sessions.messages(chat.id).pendingPermissions.map((p) => p.id)).toEqual(['p1']);
      expect(s.sessions.waitingOnAccount(a.id)).toBe(true);
      expect(s.sessions.waitingOnAccount('another-account')).toBe(false);
    } finally { s.cleanup(); }
  });
});
