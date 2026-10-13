import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { askingQuestion, crashMidTurn, editWithPermission, failingTurn, helloTurn } from './fixtures/scenarios.js';
import { makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver status', () => {
  it('edit turn: working → needs_you(permission) → working → done, with worked + files_changed', async () => {
    const t = new FakeTransport(editWithPermission());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'change a to b' });
    await until(() => seen.permissions.length === 1, 'permission');
    expect(driver.status).toBe('needs_you');
    expect(seen.permissions[0]).toMatchObject({ id: 'req_1', tool: 'Edit', title: 'Claude wants to edit a.ts', allowAlways: true });
    driver.answerPermission('req_1', { decision: 'allow' });
    await until(() => driver.status === 'done', 'done');
    expect(seen.statuses).toEqual([
      { status: 'working' }, { status: 'needs_you', attention: 'permission' }, { status: 'working' }, { status: 'done', attention: 'done' },
    ]);
    expect(seen.messages.find((m) => m.role === 'system')?.parts).toEqual([
      { type: 'worked', durationMs: 0, toolCount: 1 },
      { type: 'files_changed', files: [{ path: '/tmp/proj/a.ts', add: 2, del: 1 }] },
    ]);
    expect(seen.messages.find((m) => m.id === 'tool:toolu_1')?.parts).toEqual([{ type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false }]);
    expect(t.last.permissionResults).toEqual([{ behavior: 'allow', updatedInput: { file_path: '/tmp/proj/a.ts', old_string: 'a', new_string: 'b\nc' } }]);
    await driver.stop();
  });
  it('plain turn ends done with no summary', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(helloTurn()));
    await driver.start(startOpts);
    await driver.send({ text: 'hi' });
    await until(() => driver.status === 'done', 'done');
    expect(seen.messages.some((m) => m.role === 'system')).toBe(false);
    await driver.stop();
  });
  it('IDX-101: a turn whose reply ends in a question finishes as done (only real prompts wait on you)', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(askingQuestion()));
    await driver.start(startOpts);
    await driver.send({ text: 'set up a db' });
    await until(() => driver.status === 'done', 'done');
    expect(seen.statuses.at(-1)).toEqual({ status: 'done', attention: 'done' });
    expect(seen.statuses.some((s) => s.status === 'needs_you')).toBe(false);
    await driver.stop();
  });
  it('error result → error with detail', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(failingTurn()));
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.status === 'error', 'error');
    expect(seen.statuses.at(-1)).toEqual({ status: 'error', attention: 'error', detail: 'API overloaded' });
    await driver.stop();
  });
  it('process crash → failure event + error status; further sends rejected', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(crashMidTurn()));
    await driver.start(startOpts);
    await driver.send({ text: 'x' });
    await until(() => driver.status === 'error', 'crash');
    expect(seen.failures).toEqual(['Claude Code process exited with code 1']);
    await expect(driver.send({ text: 'y' })).rejects.toThrow(/dead/);
  });
});
