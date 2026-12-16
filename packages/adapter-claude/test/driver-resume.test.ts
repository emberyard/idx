import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { DriverStartError, cliHasAccountSwitch } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { failingTurn, idleOnly } from './fixtures/scenarios.js';
import { fakeSessions, idN, makeDriver, startOpts } from './driver-harness.js';

const existing = '33333333-3333-4333-8333-333333333333';
const known: SDKSessionInfo[] = [{ sessionId: existing, summary: 'Fix the bug', lastModified: 1 }];

describe('ClaudeDriver resume/fork', () => {
  it('resumes by id without a sessionId option', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.resume({ ...startOpts, providerSessionId: existing });
    expect(t.last.options.resume).toBe(existing);
    expect(t.last.options.sessionId).toBeUndefined();
    expect(t.last.options.forkSession).toBeUndefined();
    expect(driver.providerSessionId).toBe(existing);
    expect(seen.providerIds).toEqual([existing]);
    await driver.stop();
  });
  it('forks to a fresh id', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.resume({ ...startOpts, providerSessionId: existing, fork: true });
    expect(t.last.options).toMatchObject({ resume: existing, forkSession: true, sessionId: idN(1) });
    expect(driver.providerSessionId).toBe(idN(1));
    await driver.stop();
  });
  it('fails fast for unknown sessions without spawning', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions([]) });
    await expect(driver.resume({ ...startOpts, providerSessionId: existing })).rejects.toThrow(DriverStartError);
    expect(t.queries).toHaveLength(0);
  });
  it('passes model and mode through on resume', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.resume({ ...startOpts, mode: 'plan', model: 'fixture-alt', providerSessionId: existing });
    expect(t.last.options).toMatchObject({ permissionMode: 'plan', model: 'fixture-alt' });
    await driver.stop();
  });
  it('retries on the same driver after a failed resume (dead -> resume allowed), surfacing error status', async () => {
    const t = new FakeTransport({ ...idleOnly(), initError: 'boom' }, idleOnly());
    const { driver, seen } = makeDriver(t, { sessions: fakeSessions(known) });
    await expect(driver.resume({ ...startOpts, providerSessionId: existing })).rejects.toThrow(DriverStartError);
    expect(driver.status).toBe('error');
    expect(seen.statuses.at(-1)).toMatchObject({ status: 'error', attention: 'error' });
    await driver.resume({ ...startOpts, providerSessionId: existing });
    expect(driver.status).toBe('idle');
    expect(t.queries).toHaveLength(2);
    await driver.stop();
  });
  it('ticket 1649: resume on a running CLI whose last turn failed clears the error and keeps the process (never "Cannot resume: the chat is running")', async () => {
    const t = new FakeTransport(failingTurn());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known) });
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.status === 'error', 'error');
    await expect(driver.resume({ ...startOpts, providerSessionId: existing })).resolves.toBeUndefined();
    expect(driver.status).toBe('idle');
    expect(t.queries).toHaveLength(1);
    await driver.stop();
  });
  it('unknown session marks the driver error/error (rail treats it as needs-you)', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver, seen } = makeDriver(t, { sessions: fakeSessions([]) });
    await expect(driver.resume({ ...startOpts, providerSessionId: existing })).rejects.toThrow(DriverStartError);
    expect(seen.statuses.at(-1)).toMatchObject({ status: 'error', attention: 'error' });
  });
});

describe('IDX-1736 account switch flag', () => {
  it('a resume the host marked as an account switch gets --allow-account-switch on a CLI that has it', async () => {
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { sessions: fakeSessions(known), claudeVersion: () => '2.1.348' });
    await driver.resume({ ...startOpts, providerSessionId: existing, allowAccountSwitch: true });
    expect(t.last.options.extraArgs).toHaveProperty('allow-account-switch', null);
    await driver.stop();
  });
  it('no flag without the mark, on an older CLI, on an unknown version, or on a new chat', async () => {
    const cases: Array<{ version: string | undefined; mark: boolean }> = [
      { version: '2.1.348', mark: false }, { version: '2.1.340', mark: true }, { version: undefined, mark: true },
    ];
    for (const c of cases) {
      const t = new FakeTransport(idleOnly());
      const { driver } = makeDriver(t, { sessions: fakeSessions(known), claudeVersion: () => c.version });
      await driver.resume({ ...startOpts, providerSessionId: existing, ...(c.mark ? { allowAccountSwitch: true } : {}) });
      expect(t.last.options.extraArgs, JSON.stringify(c)).not.toHaveProperty('allow-account-switch');
      await driver.stop();
    }
    const t = new FakeTransport(idleOnly());
    const { driver } = makeDriver(t, { claudeVersion: () => '2.1.348' });
    await driver.start({ ...startOpts, allowAccountSwitch: true });
    expect(t.last.options.extraArgs).not.toHaveProperty('allow-account-switch');
    await driver.stop();
  });
  it('version gate: 2.1.341 and later only', () => {
    expect(cliHasAccountSwitch('2.1.341')).toBe(true);
    expect(cliHasAccountSwitch('2.2.0')).toBe(true);
    expect(cliHasAccountSwitch('2.1.340')).toBe(false);
    expect(cliHasAccountSwitch(undefined)).toBe(false);
    expect(cliHasAccountSwitch('garbage')).toBe(false);
  });
});
