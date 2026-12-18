import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ACP_COPY } from '@idx/protocol/config-acp-agents';
import { AcpAgentService } from '../src/acp/acp-agent-service.js';
import { accountFolder, buildAccountEnv } from '../src/accounts/account-env.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, seedProject, unlockedSecrets, type TestEnv } from './helpers.js';

describe('added agents and separate account folders', () => {
  let env: TestEnv;
  afterEach(() => env?.cleanup());

  function open() {
    env = makeTestEnv();
    const secrets = unlockedSecrets(env.deps);
    const profiles = new ProfileService(env.deps, secrets, { home: env.root, env: {} });
    const agents = new AcpAgentService({ db: env.deps.db, now: env.deps.now, profiles, env: { PATH: '' } });
    return { profiles, agents };
  }

  it('refuses a blank name, a shell command, and quotes', async () => {
    const { agents } = open();
    await expect(agents.add({ name: '  ', command: 'npx' })).rejects.toThrow(ACP_COPY.nameEmpty);
    await expect(agents.add({ name: 'X', command: 'bash -c echo' })).rejects.toThrow(ACP_COPY.commandShape);
    await expect(agents.add({ name: 'X', command: 'npx', args: '"quoted"' })).rejects.toThrow(ACP_COPY.quotes);
    await expect(agents.add({ name: 'X', command: '../bin/agent' })).rejects.toThrow(ACP_COPY.commandDots);
  });

  it('stores a catalog agent without downloading, and a second account gets its own home', async () => {
    const { agents, profiles } = open();
    const row = await agents.add({ catalogId: 'cline' });
    expect(row.command).toBe('npx');
    expect(row.args).toEqual(['cline@3.0.75', '--acp']);
    expect(row.installedWhy).toContain('The registry lists 3.0.75');
    expect(row.installedWhy).toContain('does not install the package until a chat starts');
    await expect(agents.add({ catalogId: 'cline' })).rejects.toThrow(ACP_COPY.alreadyAdded);
    const home = await profiles.create('acp-home', 'Other', { acpAgentId: row.id });
    const launch = await profiles.resolveLaunch(home.id, { prepare: false });
    const folder = accountFolder(env.deps.paths.root, home.id, 'acp-home');
    expect(launch.env.HOME).toBe(folder);
    expect(launch.env.XDG_CONFIG_HOME).toBe(join(folder!, '.config'));
    expect(launch.env.XDG_DATA_HOME).toBe(join(folder!, '.local', 'share'));
    const first = await profiles.resolveLaunch(row.profileId, { prepare: false });
    expect(first.env.HOME).toBeUndefined();
  });

  it('will not remove an agent that still has a chat, and will not delete its first account alone', async () => {
    const { agents, profiles } = open();
    const row = await agents.add({ name: 'Local', command: 'npx', args: 'local-agent' });
    seedProject(env.deps.db, 'p1', join(env.root, 'proj'));
    env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1','p1',?,'acp','t','idle',1,1,1)`).run(row.profileId);
    expect(() => agents.remove(row.id)).toThrow(ACP_COPY.removeChats);
    expect(() => profiles.delete(row.profileId)).toThrow(ACP_COPY.removeAccount);
    env.deps.db.prepare('DELETE FROM sessions WHERE id = ?').run('s1');
    agents.remove(row.id);
    expect(await agents.list()).toEqual([]);
  });

  it('gives each extra account its own folder, and an added agent has no single built-in account', async () => {
    const { profiles } = open();
    const root = env.deps.paths.root;
    const codex = buildAccountEnv({ id: 'c', kind: 'codex-home', config: {}, dataRoot: root });
    expect(codex.env.CODEX_HOME).toBe(accountFolder(root, 'c', 'codex-home'));
    expect(codex.env.HOME).toBeUndefined();
    expect(buildAccountEnv({ id: 'k', kind: 'kimi-home', config: {}, dataRoot: root }).env.KIMI_CODE_HOME).toBe(accountFolder(root, 'k', 'kimi-home'));
    expect(buildAccountEnv({ id: 'g', kind: 'grok-home', config: {}, dataRoot: root }).env.GROK_HOME).toBe(accountFolder(root, 'g', 'grok-home'));
    const cursor = buildAccountEnv({ id: 'u', kind: 'cursor-home', config: {}, dataRoot: root });
    expect(cursor.env.CURSOR_CONFIG_DIR).toBe(accountFolder(root, 'u', 'cursor-home'));
    expect(cursor.env).not.toHaveProperty('AGENT_SERVE_CONFIG_DIR');
    expect(buildAccountEnv({ id: 'o', kind: 'opencode-config', config: {}, dataRoot: root }).env.OPENCODE_CONFIG_DIR).toBe(accountFolder(root, 'o', 'opencode-config'));
    const acp = buildAccountEnv({ id: 'a', kind: 'acp-home', config: { acpHomeEnv: 'MY_AGENT_HOME' }, dataRoot: root });
    expect(acp.env.MY_AGENT_HOME).toBe(accountFolder(root, 'a', 'acp-home'));
    expect(acp.env.HOME).toBe(acp.env.MY_AGENT_HOME);
    const one = await profiles.create('codex-home', 'One');
    const two = await profiles.create('codex-home', 'Two');
    const first = await profiles.resolveLaunch(one.id, { prepare: false });
    const second = await profiles.resolveLaunch(two.id, { prepare: false });
    expect(first.env.CODEX_HOME).not.toBe(second.env.CODEX_HOME);
    expect(first.env.CODEX_HOME).toContain(one.id);
    expect(() => profiles.defaultFor('acp')).toThrow(ACP_COPY.noBuiltIn);
  });
});
