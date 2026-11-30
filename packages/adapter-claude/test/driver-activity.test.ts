import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { ActivityShape } from '@idx/protocol/driver';
import { FakeTransport, until, type Fixture } from './fake-transport.js';
import { assistant, emit, init, replay, result, SID } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';

const sys = (subtype: string, extra: Record<string, unknown>): SDKMessage =>
  ({ type: 'system', subtype, uuid: `00000000-0000-4000-8000-${subtype.length.toString().padStart(12, '0')}`, session_id: SID, ...extra }) as unknown as SDKMessage;
const hook = sys('hook_response', { hook_id: 'h-start', hook_name: 'SessionStart:startup', hook_event: 'SessionStart', output: '{"systemMessage":"Hello from a hook"}', stdout: '', stderr: '', exit_code: 0, outcome: 'success' });

/** A turn that starts a background shell, ends, then Claude continues on its own when the shell finishes. */
const backgroundThenAutoTurn = (): Fixture => ({ name: 'bg-auto-turn', sdkVersion: '0.3.296', context: { totalTokens: 62000, maxTokens: 200000, percentage: 31 }, steps: [
  emit(hook),
  { kind: 'awaitInput' }, emit(init()), emit(replay('run tests in the background')),
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_bg', name: 'Bash', input: { command: 'npm test', run_in_background: true } })),
  emit(sys('task_started', { task_id: 'bash1', tool_use_id: 'toolu_bg', description: 'npm test', task_type: 'local_bash', is_backgrounded: true })),
  emit(assistant('msg_2', { type: 'text', text: 'Started.' })), emit(result()),
  { kind: 'awaitGate' },
  emit(sys('task_notification', { task_id: 'bash1', tool_use_id: 'toolu_bg', status: 'completed', output_file: '/tmp/t/bash1.output', summary: 'Background command "npm test" completed (exit code 0)' })),
  emit(assistant('msg_3', { type: 'text', text: 'Tests passed.' })),
  emit(result({ usage: { input_tokens: 10, output_tokens: 5 } as never })),
  { kind: 'awaitInput' },
] });

/** IDX-342: a foreground and a background sub-agent report model-written progress lines; the background one keeps reporting after the turn's result. */
const progressLines = (): Fixture => ({ name: 'progress-lines', sdkVersion: '0.3.296', context: { totalTokens: 1000, maxTokens: 200000, percentage: 1 }, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('audit')),
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_fg', name: 'Agent', input: { description: 'Map callers', subagent_type: 'Explore', prompt: 'p' } })),
  emit(sys('task_started', { task_id: 'fg1', tool_use_id: 'toolu_fg', description: 'Map callers', subagent_type: 'Explore', task_type: 'local_agent' })),
  emit(sys('task_progress', { task_id: 'fg1', tool_use_id: 'toolu_fg', description: 'Running Grep', usage: { total_tokens: 100, tool_uses: 1, duration_ms: 900 }, last_tool_name: 'Grep' })),
  emit(sys('task_progress', { task_id: 'fg1', tool_use_id: 'toolu_fg', description: 'Running Read', summary: 'Tracing who calls syncInvoices', usage: { total_tokens: 200, tool_uses: 2, duration_ms: 1900 }, last_tool_name: 'Read' })),
  emit(sys('task_started', { task_id: 'bg1', tool_use_id: 'toolu_bg', description: 'Review tests', subagent_type: 'general-purpose', task_type: 'local_agent', is_backgrounded: true })),
  emit(assistant('msg_2', { type: 'text', text: 'Started.' })), emit(result()),
  { kind: 'awaitGate' },
  emit(sys('task_progress', { task_id: 'bg1', tool_use_id: 'toolu_bg', description: 'Running Glob', summary: 'Listing the retry tests', usage: { total_tokens: 50, tool_uses: 1, duration_ms: 400 } })),
  { kind: 'awaitInput' },
] });

describe('ClaudeDriver — IDX-342 sub-agent progress lines reach the store as task messages', () => {
  it('foreground and background agents both carry the model-written line; a step description never replaces it; idle chats still get it', async () => {
    const t = new FakeTransport(progressLines());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'audit' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'turn done');
    const last = (id: string) => seen.messages.filter((m) => m.id === id).at(-1)?.parts[0];
    expect(last('task:fg1')).toMatchObject({ type: 'task', status: 'running', summary: 'Tracing who calls syncInvoices', toolUses: 2, lastTool: 'Read' });
    expect(seen.messages.filter((m) => m.id === 'task:fg1').map((m) => (m.parts[0] as { summary?: string }).summary)).toEqual([undefined, 'Running Grep', 'Tracing who calls syncInvoices']);
    t.last.openGate();
    await until(() => (last('task:bg1') as { summary?: string } | undefined)?.summary === 'Listing the retry tests', 'background line while idle');
    await driver.stop();
  });
});

describe('ClaudeDriver — IDX-62 agent activity', () => {
  it('times an auto-turn from its own start, shows it working, and marks the background finish before it', async () => {
    let clock = 1000;
    const t = new FakeTransport(backgroundThenAutoTurn());
    const { driver, seen } = makeDriver(t, { now: () => clock });
    const activity: ActivityShape[] = [];
    driver.events.on('activity', (a) => activity.push(a));
    await driver.start(startOpts);
    clock = 2000;
    await driver.send({ text: 'run tests in the background' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'first turn done');
    // Idle for a long time, then the shell finishes and Claude replies on its own.
    clock = 170_000;
    const before = seen.statuses.length;
    t.last.openGate();
    await until(() => seen.messages.some((m) => m.id === 'msg_3' && m.partial === false), 'auto reply');
    await until(() => seen.messages.filter((m) => m.id.startsWith('turn:')).length === 2, 'second summary');
    expect(seen.statuses.slice(before).some((s) => s.status === 'working')).toBe(true);
    expect(driver.status).toBe('done');
    // "Worked for" of the auto-turn counts from its first output (170s), not from the prompt at 2s.
    const summaries = seen.messages.filter((m) => m.id.startsWith('turn:'));
    expect(summaries.at(-1)?.parts.find((p) => p.type === 'usage')).toMatchObject({ durationMs: 0 });
    const ids = seen.messages.map((m) => m.id);
    expect(ids.indexOf('task-done:bash1:')).toBeLessThan(ids.indexOf('msg_3'));
    expect(seen.messages.find((m) => m.id === 'task:bash1' && m.parts[0]?.type === 'task' && m.parts[0].status === 'completed')).toBeDefined();
    await driver.stop();
  });

  it('Stop during a turn Claude started on its own interrupts it', async () => {
    const f = backgroundThenAutoTurn();
    // Hold the auto-turn open (no result) until it is interrupted.
    const at = f.steps.findIndex((st) => st.kind === 'emit' && st.message.type === 'assistant' && st.message.message.id === 'msg_3');
    f.steps.splice(at + 1, 0, { kind: 'awaitInterrupt' });
    const t = new FakeTransport(f);
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'first turn done');
    t.last.openGate();
    await until(() => seen.messages.some((m) => m.id === 'msg_3'), 'auto reply');
    expect(driver.status).toBe('working');
    await driver.interrupt();
    expect(t.last.calls.map((c) => c.method)).toContain('interrupt');
    await until(() => driver.status !== 'working', 'interrupted turn ends');
    await driver.stop();
  });

  it('holds SessionStart hook notices until the next prompt, then shows them before it', async () => {
    const t = new FakeTransport(backgroundThenAutoTurn());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await until(() => t.last.inputs.length === 0, 'started');
    expect(seen.messages.some((m) => m.id.startsWith('hook:'))).toBe(false);
    await driver.send({ text: 'run tests in the background' });
    const ids = seen.messages.map((m) => m.id);
    const hookAt = ids.findIndex((m) => m.startsWith('hook:'));
    expect(hookAt).toBeGreaterThanOrEqual(0);
    expect(hookAt).toBeLessThan(ids.findIndex((m) => m.startsWith('00000000')));
    await driver.stop();
  });

  it('reports context use after each turn and stops a task through the SDK', async () => {
    const t = new FakeTransport(backgroundThenAutoTurn());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => seen.messages.some((m) => m.id.startsWith('context:')), 'context');
    expect(seen.messages.find((m) => m.id.startsWith('context:'))?.parts).toEqual([{ type: 'context', usedTokens: 62000, maxTokens: 200000, percentage: 31 }]);
    expect(t.last.calls.find((c) => c.method === 'getContextUsage')?.args).toEqual([{ detail: 'summary' }]);
    await driver.stopTask('bash1');
    expect(t.last.calls.at(-1)).toEqual({ method: 'stopTask', args: ['bash1'] });
    await driver.stop();
  });

  it('a compaction asks for the new context figure at once; an answer still at the old size is not a reading', async () => {
    const boundary = sys('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 62000, post_tokens: 9000 } });
    const run = async (context: { totalTokens: number; maxTokens: number; percentage: number }) => {
      const t = new FakeTransport({ name: 'compact', sdkVersion: '0.3.296', context, steps: [{ kind: 'awaitInput' }, emit(init()), emit(replay('/compact')), emit(boundary), { kind: 'awaitInput' }] });
      const { driver, seen } = makeDriver(t);
      await driver.start(startOpts);
      await driver.send({ text: '/compact' });
      await until(() => t.last.calls.some((c) => c.method === 'getContextUsage'), 'context asked right after the compaction');
      await new Promise((r) => setTimeout(r, 20));
      const readings = seen.messages.filter((m) => m.id.startsWith('context:'));
      await driver.stop();
      return readings;
    };
    expect((await run({ totalTokens: 9000, maxTokens: 200000, percentage: 4.5 })).map((m) => m.parts[0])).toEqual([{ type: 'context', usedTokens: 9000, maxTokens: 200000, percentage: 4.5 }]);
    expect(await run({ totalTokens: 62000, maxTokens: 200000, percentage: 31 })).toEqual([]);
  });

  it('IDX-80: a context answer with missing numbers is skipped, never emitted', async () => {
    const t = new FakeTransport({ ...backgroundThenAutoTurn(), context: { percentage: 12 } as never });
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => t.last.calls.some((c) => c.method === 'getContextUsage'), 'context asked');
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'turn done');
    await new Promise((r) => setTimeout(r, 20));
    expect(seen.messages.some((m) => m.id.startsWith('context:'))).toBe(false);
    await driver.stop();
  });

  it('IDX-80: a missing percentage is derived from the token counts', async () => {
    const t = new FakeTransport({ ...backgroundThenAutoTurn(), context: { totalTokens: 50000, maxTokens: 200000 } as never });
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => seen.messages.some((m) => m.id.startsWith('context:')), 'context');
    expect(seen.messages.find((m) => m.id.startsWith('context:'))?.parts).toEqual([{ type: 'context', usedTokens: 50000, maxTokens: 200000, percentage: 25 }]);
    await driver.stop();
  });

  it('marks still-running tasks stopped when the chat closes', async () => {
    const t = new FakeTransport(backgroundThenAutoTurn());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => seen.messages.some((m) => m.id === 'task:bash1'), 'task started');
    await driver.stop();
    const last = seen.messages.filter((m) => m.id === 'task:bash1').at(-1);
    expect(last?.parts[0]).toMatchObject({ type: 'task', status: 'stopped', error: 'The chat was closed' });
  });
});
