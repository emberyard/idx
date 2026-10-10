import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { ClaudeSessionDriver } from '@idx/protocol/driver';
import { ClaudeDriver, DriverStateError } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { assistant, emit, init } from './fixtures/builders.js';
import { editWithPermission, idleOnly, interruptible } from './fixtures/scenarios.js';
import { fakeSessions, idN, makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver pause/handoff', () => {
  it('satisfies the full ClaudeSessionDriver contract', () => {
    const d: ClaudeSessionDriver = new ClaudeDriver({ sessionId: 's', claudeExecutable: '/opt/claude-test', baseEnv: {}, terminalOnlyCommands: [], pauseGraceMs: 1 });
    expect(d.kind).toBe('claude');
  });
  it('pause closes the SDK process and returns the terminal resume command', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    const info = await driver.pause();
    expect(info).toEqual({ providerSessionId: idN(1), command: '/opt/claude-test', args: ['--resume', idN(1)], cwd: '/tmp/proj' });
    expect(seen.paused).toEqual([info]);
    expect(t.last.closed).toBe(true);
    expect(driver.status).toBe('idle');
    await expect(driver.send({ text: 'x' })).rejects.toThrow(/paused/);
    await expect(driver.setModel('fixture-alt')).rejects.toThrow(DriverStateError);
  });
  it('pause mid-turn interrupts first and cancels pending permissions', async () => {
    const t = new FakeTransport(editWithPermission());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'edit' });
    await until(() => seen.permissions.length === 1, 'permission');
    await driver.pause();
    expect(t.last.calls.map((c) => c.method)).toContain('interrupt');
    expect(seen.resolved).toContainEqual({ id: 'req_1', resolvedAs: 'cancelled' });
  });
  it('waits for the interrupted turn result before closing', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'tool_use');
    await driver.pause();
    expect(seen.messages.some((m) => m.role === 'system')).toBe(true);
  });
  it('resume after the terminal exits reattaches to the same session', async () => {
    const known: SDKSessionInfo[] = [{ sessionId: idN(1), summary: 's', lastModified: 1 }];
    const t = new FakeTransport(idleOnly(), idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.start(startOpts);
    await driver.pause();
    await driver.resume({ ...startOpts, providerSessionId: idN(1) });
    expect(t.queries).toHaveLength(2);
    expect(t.last.options.resume).toBe(idN(1));
    await driver.stop();
  });
  it('stop is idempotent', async () => {
    const { driver } = makeDriver(new FakeTransport(idleOnly()));
    await driver.start(startOpts);
    await driver.stop();
    await driver.stop();
  });
  it('finalises a still-growing assistant message (partial: false) when paused without a result', async () => {
    const t = new FakeTransport({ name: 'open-msg', sdkVersion: '0.3.296', steps: [
      { kind: 'awaitInput' }, emit(init()), emit(assistant('msg_1', { type: 'text', text: 'Working on' })), { kind: 'awaitInput' },
    ] });
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'assistant');
    await driver.pause();
    const versions = seen.messages.filter((m) => m.id === 'msg_1');
    expect(versions.map((m) => m.partial)).toEqual([true, false]);
  });
});
