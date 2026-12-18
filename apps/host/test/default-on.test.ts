import { afterEach, describe, expect, it } from 'vitest';
import { LABS } from '@idx/protocol/config';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { LabsService } from '../src/labs/labs-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

describe('unset means on (IDX-1259)', () => {
  let env: TestEnv;
  afterEach(() => env?.cleanup());

  it('a fresh profile ships working labs on, and a stored off stays off', () => {
    env = makeTestEnv();
    const labs = new LabsService({ db: env.deps.db, log: () => {}, features: LABS.features });
    expect(labs.state('settings.cli-bridge')).toBe('on');
    expect(labs.state('chats.worktree-per-task')).toBe('on');
    expect(labs.state('chats.memory-vectors')).toBe('on');
    expect(labs.state('chats.auto-park')).toBe('off'); // archives chats on its own: never on without a yes
    expect(labs.state('agents.codex')).toBe('on'); // ticket 1383: ran against a real Codex (#1200)
    expect(labs.state('desktop.browser')).toBe('off');
    expect(env.deps.db.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'lab:%'").get()).toEqual({ n: 0 });
    labs.set({ id: 'settings.cli-bridge', state: 'off' });
    const again = new LabsService({ db: env.deps.db, log: () => {}, features: LABS.features });
    expect(again.state('settings.cli-bridge')).toBe('off');
    expect(again.state('chats.auto-park')).toBe('off');
  });

  it('a fresh settings table archives empty chats, and an explicit off stays off', () => {
    env = makeTestEnv();
    const settings = new SettingsService(env.deps);
    const fresh = settings.get();
    expect(fresh.tidyEmptyChats).toBe(true);
    expect(fresh.notifyFinished).toBeUndefined();
    expect(fresh.mcpOrchestrate).toBeUndefined();
    expect(fresh.mcpControlChats).toBeUndefined();
    expect(fresh.mcpDangerous).toBeUndefined();
    expect(fresh.autonomousStart).toBeUndefined();
    expect(fresh.phoneAccessDefault).toBe('off');
    settings.set({ tidyEmptyChats: false, mcpOrchestrate: false });
    expect(settings.get().tidyEmptyChats).toBe(false);
    expect(settings.get().mcpOrchestrate).toBe(false);
  });

  it('the agent server uses the group default when the key was never stored', () => {
    env = makeTestEnv();
    const settings = new SettingsService(env.deps);
    const bridge = new CliBridge({
      db: env.deps.db, now: () => 1, log: () => {}, allowed: () => true, labs: () => ({ features: [] }) as never,
      settings, projects: { list: () => [] }, sessions: { list: () => [] }, attention: { list: () => [] }, version: '0', command: () => 'x',
    });
    const groups = bridge.state().groups ?? [];
    const on = Object.fromEntries(groups.map((g) => [g.id, g.on]));
    expect(on).toMatchObject({ read: true, chatText: true, settings: true, memory: true, orchestrate: true, chats: true, dangerous: false });
    settings.set({ mcpOrchestrate: false });
    expect(bridge.state().groups?.find((g) => g.id === 'orchestrate')?.on).toBe(false);
    expect(bridge.state().groups?.find((g) => g.id === 'read')?.on).toBe(true);
  });

  it('Kimi and OpenCode are available unless a stored off says otherwise (then listed, marked off)', () => {
    env = makeTestEnv();
    const secrets = unlockedSecrets(env.deps);
    const listed = new ProfileService(env.deps, secrets, { home: env.root, env: {} }).listPublic().map((p) => p.provider);
    expect(listed).toContain('kimi');
    expect(listed).toContain('opencode');
    const hidden = new ProfileService(env.deps, secrets, { kimiEnabled: () => false, opencodeEnabled: () => false }).listPublic().map((p) => p.provider);
    expect(hidden).toContain('kimi'); // IDX-1447: kept, marked off
    const marked = new ProfileService(env.deps, secrets, { kimiEnabled: () => false, opencodeEnabled: () => false }).listPublic();
    expect(marked.filter((p) => p.provider === 'kimi' || p.provider === 'opencode').every((p) => p.off === true && p.available === false)).toBe(true);
  });
});
