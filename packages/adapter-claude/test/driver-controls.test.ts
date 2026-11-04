import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { commandsChanged, emit, init, result } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';
import type { Fixture } from './fake-transport.js';

const controls = (): Fixture => ({
  name: 'controls', sdkVersion: '0.3.296',
  models: [{ value: 'default', displayName: 'Default', description: 'Recommended', supportsAutoMode: true }, { value: 'fixture-alt', displayName: 'Alt', description: 'Alt', resolvedModel: 'fixture-alt-9-9' }],
  commands: [{ name: 'compact', description: 'Compact', argumentHint: '' }, { name: 'login', description: 'Log in', argumentHint: '' }, { name: 'statusline', description: 'Status line', argumentHint: '' }],
  steps: [{ kind: 'awaitInput' }, emit(init({ terminal_slash_commands: ['statusline'] })),
    emit(commandsChanged([{ name: 'review', description: 'Review', argumentHint: '<pr>' }])), { kind: 'awaitInput' }],
});

describe('ClaudeDriver controls', () => {
  it('setModel/setMode forward live to the SDK', async () => {
    const t = new FakeTransport(controls());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await driver.setModel('fixture-alt');
    await driver.setModel(undefined);
    await driver.setMode('plan');
    await driver.setMode('ask');
    expect(t.last.calls).toEqual([
      { method: 'setModel', args: ['fixture-alt'] }, { method: 'setModel', args: [undefined] },
      { method: 'setPermissionMode', args: ['plan'] }, { method: 'setPermissionMode', args: ['default'] },
    ]);
    await driver.stop();
  });
  it('a mid-session setMode reaches the SDK before the next turn (setPermissionMode: "for the current session")', async () => {
    const twoTurns = (): Fixture => ({
      name: 'two-turns', sdkVersion: '0.3.296',
      steps: [{ kind: 'awaitInput' }, emit(init()), emit(result()), { kind: 'awaitInput' }, emit(result()), { kind: 'awaitInput' }],
    });
    const t = new FakeTransport(twoTurns());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    expect(t.last.options).toMatchObject({ permissionMode: 'default', allowDangerouslySkipPermissions: true });
    await driver.send({ text: 'turn one' });
    await until(() => t.last.inputs.length === 1, 'turn one consumed');
    await driver.setMode('bypass');
    await driver.send({ text: 'turn two' });
    await until(() => t.last.inputs.length === 2, 'turn two consumed');
    // Same query (no restart), and the switch landed between turn one and turn two.
    expect(t.queries).toHaveLength(1);
    expect(t.last.modeChanges).toEqual([{ mode: 'bypassPermissions', inputsBefore: 1 }]);
    await driver.setMode('accept-edits');
    await driver.setMode('dont-ask');
    expect(t.last.modeChanges.map((c) => c.mode)).toEqual(['bypassPermissions', 'acceptEdits', 'dontAsk']);
    await driver.stop();
  });
  it('supportedModels comes from the SDK (never hardcoded)', async () => {
    const { driver } = makeDriver(new FakeTransport(controls()));
    await driver.start(startOpts);
    expect(await driver.supportedModels()).toEqual([
      { value: 'default', displayName: 'Default', description: 'Recommended', supportsAutoMode: true },
      { value: 'fixture-alt', displayName: 'Alt', description: 'Alt', supportsAutoMode: false, resolvedModel: 'fixture-alt-9-9' },
    ]);
    await driver.stop();
  });
  it('mcpServers maps the SDK status (Settings ▸ Connections) and keeps the last list once stopped', async () => {
    const fx = { ...controls(), mcp: [
      { name: 'github', status: 'connected' as const, scope: 'user', serverInfo: { name: 'gh', version: '1.2.0' }, tools: [{ name: 'a' }, { name: 'b' }] },
      { name: 'figma', status: 'failed' as const, source: 'plugin', error: 'spawn ENOENT' },
      { name: 'linear', status: 'needs-auth' as const },
    ] };
    const { driver } = makeDriver(new FakeTransport(fx));
    expect(await driver.mcpServers()).toEqual([]);
    await driver.start(startOpts);
    const want = [
      { name: 'github', status: 'connected', scope: 'user', toolCount: 2, toolNames: ['a', 'b'], serverVersion: '1.2.0' },
      { name: 'figma', status: 'failed', scope: 'plugin', toolCount: 0, error: 'spawn ENOENT' },
      { name: 'linear', status: 'needs-auth', toolCount: 0 },
    ];
    expect(await driver.mcpServers()).toEqual(want);
    await driver.stop();
    expect(await driver.mcpServers()).toEqual(want);
  });
  it('a CLI whose server status answers nothing lists no servers instead of failing (Settings showed a raw "reading map" error)', async () => {
    const t = new FakeTransport({ ...controls() });
    const { driver: d2 } = makeDriver(t);
    await d2.start(startOpts);
    t.last.mcpServerStatus = () => Promise.resolve(undefined as never);
    expect(await d2.mcpServers()).toEqual([]);
    await d2.stop();
  });
  it('ticket 202: setChatOptions applies effort / fast mode / output style through applyFlagSettings (session only); the model list carries what the CLI said', async () => {
    const t = new FakeTransport({ ...controls(), models: [{ value: 'm1', displayName: 'M1', description: '', supportsEffort: true, supportedEffortLevels: ['low', 'high'], supportsFastMode: true }, { value: 'm2', displayName: 'M2', description: '' }] });
    const { driver } = makeDriver(t);
    await expect(driver.setChatOptions({ effort: 'high' })).rejects.toThrow();
    await driver.start(startOpts);
    await driver.setChatOptions({ effort: 'high', fastMode: true });
    await driver.setChatOptions({ effort: null, outputStyle: 'Explanatory' });
    await driver.setChatOptions({});
    expect(t.last.calls.filter((c) => c.method === 'applyFlagSettings').map((c) => c.args[0])).toEqual([{ effortLevel: 'high', fastMode: true }, { effortLevel: null, outputStyle: 'Explanatory' }]);
    expect((await driver.chatOptionsInfo()).outputStyle).toBe('Explanatory');
    const models = await driver.supportedModels();
    expect(models[0]).toMatchObject({ supportsEffort: true, effortLevels: ['low', 'high'], supportsFastMode: true });
    expect(models[1]).not.toHaveProperty('supportsEffort');
    await driver.stop();
  });
  it('ticket 201: reconnectMcpServer and toggleMcpServer reach the SDK query by name; nothing runs before the CLI does', async () => {
    const t = new FakeTransport(controls());
    const { driver } = makeDriver(t);
    await expect(driver.reconnectMcpServer('github')).rejects.toThrow();
    await driver.start(startOpts);
    await driver.reconnectMcpServer('github');
    await driver.toggleMcpServer('figma', false);
    expect(t.last.calls.filter((c) => c.method === 'reconnectMcpServer' || c.method === 'toggleMcpServer').map((c) => [c.method, ...c.args])).toEqual([['reconnectMcpServer', 'github'], ['toggleMcpServer', 'figma', false]]);
    await driver.stop();
  });
  it('supportedCommands marks terminal-only commands from config and init', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(controls()));
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => seen.commands.length === 1, 'commands_changed');
    expect(seen.commands[0]).toEqual([{ name: 'review', description: 'Review', argumentHint: '<pr>', terminalOnly: false }]);
    expect((await driver.supportedCommands()).map((c) => [c.name, c.terminalOnly])).toEqual([['compact', false], ['login', true], ['statusline', true]]);
    await driver.stop();
  });
  it('emits fileWillChange from the PreToolUse hook, before the tool runs', async () => {
    const t = new FakeTransport(controls());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    const seen: unknown[] = [];
    driver.events.on('fileWillChange', (e) => seen.push(e));
    const hook = t.last.options.hooks?.PreToolUse?.[0]?.hooks[1];
    await hook?.({ session_id: 'x', transcript_path: '/t', cwd: '/w', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: '/w/a.md' }, tool_use_id: 'tu9' }, 'tu9', { signal: new AbortController().signal });
    expect(seen).toEqual([{ path: '/w/a.md', toolUseId: 'tu9' }]);
    await driver.stop();
  });
});

describe('ticket 200: moveToBackground', () => {
  it('forwards the tool call id (or none = all) to the SDK query; false when nothing matched', async () => {
    const t = new FakeTransport(controls());
    const { driver } = makeDriver(t);
    await expect(driver.moveToBackground()).rejects.toThrow();
    await driver.start(startOpts);
    expect(await driver.moveToBackground('toolu_1')).toBe(true);
    expect(await driver.moveToBackground()).toBe(true);
    expect(await driver.moveToBackground('nope')).toBe(false);
    expect(t.last.calls.filter((c) => c.method === 'backgroundTasks').map((c) => c.args)).toEqual([['toolu_1'], [undefined], ['nope']]);
    await driver.stop();
  });
});
