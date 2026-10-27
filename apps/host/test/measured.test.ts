import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-662: the host hands IDX's measured figures to the chat with the next message, and answers the chat's totals. */
describe('IDX-662 measured actuals reach the chat', () => {
  let env: SessionEnv;
  let sid: string;
  beforeEach(async () => {
    env = makeSessionEnv({ settings: { get: () => ({ sandboxCleanupDays: 0 }) } });
    sid = (await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id;
  });
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

  const sends = () => env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });
  const endTurn = async (ms: number, steps: number, extra: Record<string, unknown> = {}) => {
    const ts = env.tick(10); // the turn ends after the message that started it
    env.lastDriver().events.emit('message', {
      id: `turn:${ts}-${ms}`, sessionId: sid, role: 'system', ts,
      parts: [{ type: 'worked', durationMs: ms, toolCount: steps }, { type: 'usage', inputTokens: 900, outputTokens: 12_400, durationMs: ms, costUsd: 0, totalCostUsd: 0, totalTokens: 0, ...extra }],
    });
    env.tick(10); // and before the next one
  };

  it('the first message carries no figures; the next one carries the last turn and the chat so far, hidden; the chat shows only the typed text', async () => {
    await env.sessions.send(sid, { text: 'first' });
    expect(sends()[0]!.context).toBeUndefined();
    await endTurn(833_000, 48, { cliDurationMs: 830_000 });
    await env.sessions.send(sid, { text: 'how long did that take?' });
    const ctx = sends()[1]!.context!;
    expect(ctx).toContain('IDX measured (its own clock; use these as your actuals): last turn 13m 53s, 48 steps, 12.4k tokens out; this chat so far 13m 53s, 48 steps, 12.4k tokens out over 1 turn.');
    expect(ctx).toContain('This CLI reports no cost, so cost is left out.');
    expect(ctx).not.toContain('not measured');
    expect(sends()[1]!.text).toBe('how long did that take?');
    const users = env.sessions.messages(sid).messages.filter((m) => m.role === 'user').map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''));
    expect(users).toEqual(['first', 'how long did that take?']);
  });

  it('no turn ended since the person last wrote: no line (never a repeat); the totals cover every stored turn', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(60_000, 2, { costUsd: 0.1 });
    await env.sessions.send(sid, { text: 'two' });
    expect(sends()[1]!.context).toContain('last turn 1m 0s, 2 steps, 12.4k tokens out, ≈ $0.10 CLI estimate');
    await env.sessions.send(sid, { text: 'three' });
    expect(sends()[2]!.context).toBeUndefined();
    await endTurn(30_000, 1, { costUsd: 0.2 });
    const m = env.sessions.measured(sid);
    expect(m).toMatchObject({ turns: 2, ms: 90_000, steps: 3, outTokens: 24_800, last: { ms: 30_000, steps: 1 } });
    expect(m.costUsd).toBeCloseTo(0.3);
  });

  it('a driver that cannot take context gets no line', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(5_000, 1);
    env.lastDriver().acceptsContext = false;
    await env.sessions.send(sid, { text: 'two' });
    expect(sends()[1]!.context).toBeUndefined();
  });
});
