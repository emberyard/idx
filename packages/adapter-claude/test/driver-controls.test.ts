import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { commandsChanged, emit, init } from './fixtures/builders.js';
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
  it('supportedModels comes from the SDK (never hardcoded)', async () => {
    const { driver } = makeDriver(new FakeTransport(controls()));
    await driver.start(startOpts);
    expect(await driver.supportedModels()).toEqual([
      { value: 'default', displayName: 'Default', description: 'Recommended', supportsAutoMode: true },
      { value: 'fixture-alt', displayName: 'Alt', description: 'Alt', supportsAutoMode: false, resolvedModel: 'fixture-alt-9-9' },
    ]);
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
    const hook = t.last.options.hooks?.PreToolUse?.[0]?.hooks[0];
    await hook?.({ session_id: 'x', transcript_path: '/t', cwd: '/w', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: '/w/a.md' }, tool_use_id: 'tu9' }, 'tu9', { signal: new AbortController().signal });
    expect(seen).toEqual([{ path: '/w/a.md', toolUseId: 'tu9' }]);
    await driver.stop();
  });
});
