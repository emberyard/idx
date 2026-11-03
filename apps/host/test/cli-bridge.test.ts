import { CLI_BRIDGE } from '@idx/protocol/config';
import { HostSettings, type LabRow } from '@idx/protocol/schemas';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { cliBridgeCommand } from '../src/cli-bridge/command.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

const SECRET = 'sk-ant-api03-SECRETSECRETSECRET1234567890';
const TOKEN = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

interface Rig { bridge: CliBridge; settings: SettingsService; env: TestEnv; lab: { on: boolean }; spend: { v: { dayUsd: number; monthUsd: number } | null } }
function rig(env: TestEnv): Rig {
  const settings = new SettingsService(env.deps);
  const lab = { on: true };
  const spend: Rig['spend'] = { v: { dayUsd: 1.5, monthUsd: 20 } };
  const labRows = (): LabRow[] => [
    { id: 'a', name: 'Alpha', what: '', writes: '', since: '0.1.0', ships: 'on', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null },
    { id: 'b', name: 'Beta', what: '', writes: '', since: '0.1.0', ships: 'off', limited: { kind: 'projects' }, state: 'off', projects: [], cap: null },
  ];
  const bridge = new CliBridge({
    db: env.deps.db, now: env.deps.now, log: () => undefined, allowed: () => lab.on, labs: () => ({ features: labRows() }), settings,
    projects: { list: () => [{ id: 'p1', name: 'Alpha project' }, { id: 'p2', name: 'Beta project' }] },
    sessions: { list: () => [{ id: 's1', projectId: 'p1', title: 'Fix the login bug', status: 'needs_you' }, { id: 's2', projectId: 'p1', title: 'Other', status: 'working' }, { id: 's3', projectId: 'p2', title: 'Idle one', status: 'idle' }] },
    attention: { list: () => [{ sessionId: 's1', projectId: 'p1', kind: 'permission', since: 5 }] },
    spend: () => spend.v, version: '9.9.9', command: () => cliBridgeCommand({ dataDir: '/data', execPath: '/App/IDX', binPath: '/App/mcp/bin.js', embedded: true }),
  });
  return { bridge, settings, env, lab, spend };
}
const ok = (r: ReturnType<CliBridge['call']>): Record<string, unknown> => { expect(r.ok, JSON.stringify(r)).toBe(true); return (r as { data: Record<string, unknown> }).data; };
const err = (r: ReturnType<CliBridge['call']>): string => { expect(r.ok).toBe(false); return (r as { error: string }).error; };

describe('ticket 831 CLI bridge (host side)', () => {
  let env: TestEnv; let r: Rig;
  beforeEach(() => { env = makeTestEnv(); r = rig(env); });
  afterEach(() => env.cleanup());

  it('idx_about: name, version, running, only the Labs switches that are on, the switches and the tool names', () => {
    const d = ok(r.bridge.call('idx_about', {}));
    expect(d).toMatchObject({ version: '9.9.9', hostStatus: 'running', features: ['Alpha'], cliAccess: { readTools: true, writeSettings: false, chatTitles: false } });
    expect(d.tools).toEqual(CLI_BRIDGE.tools.map((t) => t.name));
  });

  it('idx_status: counts, the chats that need you, spend; titles only with the chat-titles switch', () => {
    const d = ok(r.bridge.call('idx_status', {}));
    expect(d).toMatchObject({ projects: 2, chats: 3, working: 1, needYou: 1, usage: { todayUsd: 1.5, monthUsd: 20 } });
    expect(d.needYouList).toEqual([{ kind: 'permission', project: 'Alpha project', since: 5 }]);
    r.settings.set({ mcpReadChats: true });
    expect(ok(r.bridge.call('idx_status', {})).needYouList).toEqual([{ kind: 'permission', project: 'Alpha project', since: 5, title: 'Fix the login bug' }]);
    r.spend.v = null;
    expect(ok(r.bridge.call('idx_status', {})).usage).toBeNull();
  });

  it('idx_settings_list and idx_settings_get: allow-listed keys only, with value, default, help and limits', () => {
    const list = ok(r.bridge.call('idx_settings_list', {})).settings as Array<Record<string, unknown>>;
    expect(list.map((x) => x.key)).toEqual(CLI_BRIDGE.settings.map((x) => x.key));
    expect(list.every((x) => typeof x.help === 'string' && x.help !== '')).toBe(true);
    r.settings.set({ chatIdleStopMinutes: 30 });
    const one = ok(r.bridge.call('idx_settings_get', { key: 'chatIdleStopMinutes' }));
    expect(one).toMatchObject({ key: 'chatIdleStopMinutes', value: 30, default: -1, type: 'int' });
    expect(typeof one.min).toBe('number');
    expect(typeof one.max).toBe('number');
    expect(ok(r.bridge.call('idx_settings_get', { key: 'usageTracking' }))).toMatchObject({ value: true, default: true });
    expect(err(r.bridge.call('idx_settings_get', { key: 'claudePath' }))).toContain('not a setting a CLI may use');
    expect(err(r.bridge.call('idx_settings_get', {}))).toContain('not a setting a CLI may use');
  });

  it('idx_settings_set: writes when allowed, returns old and new, logs the change, and can be undone', () => {
    r.settings.set({ mcpWriteSettings: true });
    const d = ok(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: true }));
    expect(d).toMatchObject({ key: 'tidyEmptyChats', old: false, new: true });
    expect(r.settings.get().tidyEmptyChats).toBe(true);
    const log = r.bridge.state().changes;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ key: 'tidyEmptyChats', from: false, to: true, id: d.changeId });
    const after = r.bridge.undo(log[0]!.id);
    expect(r.settings.get().tidyEmptyChats).toBe(false);
    expect(after.changes[0]?.undoneAt).toBeTypeOf('number');
    expect(() => r.bridge.undo(log[0]!.id)).toThrow();
  });

  it('undo refuses when the setting has moved since', () => {
    r.settings.set({ mcpWriteSettings: true });
    const d = ok(r.bridge.call('idx_settings_set', { key: 'sandboxCleanupDays', value: 14 }));
    r.settings.set({ sandboxCleanupDays: 3 });
    expect(() => r.bridge.undo(String(d.changeId))).toThrow(CLI_BRIDGE.copy.undoFailed);
    expect(r.settings.get().sandboxCleanupDays).toBe(3);
  });

  it('writes are refused while the write switch is off (the default) and change nothing', () => {
    expect(err(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: true }))).toBe(CLI_BRIDGE.copy.writeOff);
    expect(r.settings.get().tidyEmptyChats).toBe(false);
    expect(r.bridge.state().changes).toEqual([]);
  });

  it('writes are refused for every key that is not allow-listed, even with the write switch on', () => {
    r.settings.set({ mcpWriteSettings: true });
    const forbidden = ['claudePath', 'geminiPath', 'grokPath', 'cursorPath', 'approvalTimeoutSec', 'approvalCautionWhenAway', 'approvalAlwaysAsk', 'approvalBypassAllowed', 'autonomousStart',
      'approvalBypassAskSecrets', 'agentsControlMacApps', 'shellMode', 'trackerBaseUrl', 'mcpWriteSettings', 'mcpReadTools', 'mcpReadChats', 'phoneAccessDefault', 'workingRules', 'intelFilesEnabled', 'notExisting'];
    for (const key of forbidden) {
      expect(err(r.bridge.call('idx_settings_set', { key, value: true })), key).toContain('not a setting a CLI may use');
    }
    const s = r.settings.get();
    expect(s.mcpWriteSettings).toBe(true);
    expect(s.approvalCautionWhenAway).toBeUndefined();
    expect(s.autonomousStart).toBeUndefined();
    expect(r.bridge.state().changes).toEqual([]);
  });

  it('validates against the setting\'s own type and limits', () => {
    r.settings.set({ mcpWriteSettings: true });
    expect(err(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: 1 }))).toContain('true or false');
    expect(err(r.bridge.call('idx_settings_set', { key: 'sandboxCleanupDays', value: true }))).toContain('whole number');
    expect(err(r.bridge.call('idx_settings_set', { key: 'sandboxCleanupDays', value: 1.5 }))).toContain('whole number');
    expect(err(r.bridge.call('idx_settings_set', { key: 'sandboxCleanupDays', value: 1_000_000 }))).toContain('was not changed');
    expect(err(r.bridge.call('idx_settings_set', { key: 'chatIdleStopMinutes', value: -50 }))).toContain('was not changed');
    expect(r.bridge.state().changes).toEqual([]);
  });

  it('everything is refused while the Labs switch is off, and read tools obey their own switch', () => {
    r.lab.on = false;
    for (const t of CLI_BRIDGE.tools) expect(err(r.bridge.call(t.name, {})), t.name).toBe(CLI_BRIDGE.copy.off);
    r.lab.on = true;
    r.settings.set({ mcpReadTools: false });
    for (const t of CLI_BRIDGE.tools.filter((x) => x.kind === 'read')) expect(err(r.bridge.call(t.name, {})), t.name).toBe(CLI_BRIDGE.copy.readOff);
    expect(err(r.bridge.call('nope', {}))).toContain('Unknown tool');
  });

  it('secrets never appear in any tool output', () => {
    r.settings.set({ mcpWriteSettings: true, mcpReadChats: true, claudePath: `/x/${SECRET}`, trackerBaseUrl: `https://t.example/${SECRET}/{key}` });
    env.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('secret-ish', JSON.stringify(SECRET));
    const outputs: string[] = [];
    for (const t of CLI_BRIDGE.tools) outputs.push(JSON.stringify(r.bridge.call(t.name, { key: 'claudePath', value: true })));
    for (const x of CLI_BRIDGE.settings) outputs.push(JSON.stringify(r.bridge.call('idx_settings_get', { key: x.key })));
    outputs.push(JSON.stringify(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: true })), JSON.stringify(r.bridge.state()));
    const all = outputs.join('\n');
    for (const needle of [SECRET, 'SECRETSECRET', 'secret-ish', 'trackerBaseUrl', 'claudePath"', TOKEN, 'token']) expect(all, needle).not.toContain(needle);
  });

  it('the last guard withholds an answer that looks like a secret, whatever built it', () => {
    const leaky = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, projects: { list: () => [{ id: 'p1', name: SECRET }] } });
    expect(err(leaky.call('idx_status', {}))).toBe(CLI_BRIDGE.copy.withheld);
  });

  it('there is no tool that answers an approval or a question, sends a message or starts a chat', () => {
    const names = CLI_BRIDGE.tools.map((t) => t.name);
    expect(names).toEqual(['idx_about', 'idx_status', 'idx_settings_list', 'idx_settings_get', 'idx_settings_set']);
    for (const n of names) expect(n).not.toMatch(/approv|deny|answer|send|start|message|chat_/i);
    expect(CLI_BRIDGE.tools.filter((t) => t.kind === 'write').map((t) => t.name)).toEqual(['idx_settings_set']);
  });

  it('the allow-list holds plain booleans and whole numbers that exist in the host settings, never a path, key, trust or approval setting', () => {
    const shape = HostSettings.shape as Record<string, unknown>;
    for (const x of CLI_BRIDGE.settings) {
      expect(shape[x.key], x.key).toBeDefined();
      expect(typeof x.default).toBe(x.type === 'boolean' ? 'boolean' : 'number');
      expect(x.key).not.toMatch(/path|token|key|secret|approval|autonomous|trust|mcp|url|account|env/i);
    }
  });

  it('the command registers the server once, for the user, pinned to this data folder', () => {
    expect(r.bridge.state().command).toBe("claude mcp add idx --scope user -e ELECTRON_RUN_AS_NODE=1 -- '/App/IDX' '/App/mcp/bin.js' --data-dir '/data'");
    expect(cliBridgeCommand({ dataDir: "/d'x", execPath: '/usr/bin/node', binPath: '/b.js', embedded: false })).toBe("claude mcp add idx --scope user -- '/usr/bin/node' '/b.js' --data-dir '/d'\\''x'");
  });

  it('a corrupt change log is ignored, and the log keeps only the newest entries', () => {
    env.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(CLI_BRIDGE.changesKey, '{not json');
    expect(r.bridge.state().changes).toEqual([]);
    r.settings.set({ mcpWriteSettings: true });
    for (let i = 0; i < CLI_BRIDGE.changesMax + 3; i++) ok(r.bridge.call('idx_settings_set', { key: 'composerVim', value: i % 2 === 0 }));
    expect(r.bridge.state().changes).toHaveLength(CLI_BRIDGE.changesMax);
  });
});
