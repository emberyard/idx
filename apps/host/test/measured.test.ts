import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-662 / IDX-693: IDX owns actuals. The host answers the chat's totals; the agent gets a hidden calibration line only after a real
 * task (at least `TURN_ACTUALS.measured.calibrationMinMs`), a dollar figure only on a metered account, and is told not to report it.
 */
describe('IDX-693 measured figures: calibration only, never an invitation to narrate', () => {
  let env: SessionEnv;
  let sid: string;
  beforeEach(async () => {
    env = makeSessionEnv({ settings: { get: () => ({ sandboxCleanupDays: 0 }) } });
    sid = (await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id;
  });
  afterEach(async () => { vi.restoreAllMocks(); await env.sessions.stopAll(); env.cleanup(); });

  const sends = () => env.lastDriver().calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });
  const endTurn = async (ms: number, steps: number, extra: Record<string, unknown> = {}) => {
    const ts = env.tick(10); // the turn ends after the message that started it
    env.lastDriver().events.emit('message', {
      id: `turn:${ts}-${ms}`, sessionId: sid, role: 'system', ts,
      parts: [{ type: 'worked', durationMs: ms, toolCount: steps }, { type: 'usage', inputTokens: 900, outputTokens: 12_400, durationMs: ms, costUsd: 0, totalCostUsd: 0, totalTokens: 0, ...extra }],
    });
    env.tick(10); // and before the next one
  };

  it('after a real task the next message carries the last turn, hidden, as calibration the agent must not report; the chat shows only the typed text', async () => {
    await env.sessions.send(sid, { text: 'first' });
    expect(sends()[0]!.context).toBeUndefined();
    await endTurn(833_000, 48, { cliDurationMs: 830_000 });
    await env.sessions.send(sid, { text: 'next task' });
    const ctx = sends()[1]!.context!;
    expect(ctx).toContain('IDX timing, for calibrating your own future estimates only: last reply 13m 53s, 48 steps, 12.4k tokens out.');
    expect(ctx).toContain('The user already sees these figures in IDX. Do not quote, restate or comment on them, and do not write about the previous reply, unless the user asks.');
    for (const gone of ['use these as your actuals', 'this chat so far', 'not measured', 'reports no cost']) expect(ctx).not.toContain(gone);
    expect(sends()[1]!.text).toBe('next task');
    const users = env.sessions.messages(sid).messages.filter((m) => m.role === 'user').map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''));
    expect(users).toEqual(['first', 'next task']);
  });

  it('a quick turn (the 8 s reply of IDX-693) hands the agent nothing: no line to narrate', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(7_522, 0, { costUsd: 0.084716 });
    await env.sessions.send(sid, { text: 'two' });
    expect(sends()[1]!.context).toBeUndefined();
  });

  it('a dollar figure only on a metered account: on a plan it is a list-price estimate, not a charge', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(180_000, 3, { costUsd: 0.42 });
    await env.sessions.send(sid, { text: 'two' });
    expect(sends()[1]!.context).toContain('last reply 3m 0s, 3 steps, 12.4k tokens out.');
    expect(sends()[1]!.context).not.toContain('$');
    vi.spyOn(env.profiles, 'isMetered').mockReturnValue(true);
    await endTurn(180_000, 3, { costUsd: 0.42 });
    await env.sessions.send(sid, { text: 'three' });
    expect(sends()[2]!.context).toContain('last reply 3m 0s, 3 steps, 12.4k tokens out, ≈ $0.42 agent estimate.');
  });

  it('no turn ended since the person last wrote: no line (never a repeat); the totals cover every stored turn', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(150_000, 2, { costUsd: 0.1 });
    await env.sessions.send(sid, { text: 'two' });
    expect(sends()[1]!.context).toContain('last reply 2m 30s, 2 steps');
    await env.sessions.send(sid, { text: 'three' });
    expect(sends()[2]!.context).toBeUndefined();
    await endTurn(30_000, 1, { costUsd: 0.2 });
    env.tick(600_000); // IDX-1606: the total is capped by the chat's age; these turns took 3 minutes, so the chat is older than that
    const m = env.sessions.measured(sid);
    expect(m).toMatchObject({ turns: 2, ms: 180_000, steps: 3, outTokens: 24_800, last: { ms: 30_000, steps: 1 } });
    expect(m.costUsd).toBeCloseTo(0.3);
  });

  it('a driver that cannot take context gets no line', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(300_000, 1);
    env.lastDriver().acceptsContext = false;
    await env.sessions.send(sid, { text: 'two' });
    expect(sends()[1]!.context).toBeUndefined();
  });
  it('IDX-1606: a stored turn with a start of 0 (a time of about 56 years) is not measured, and the total never exceeds the chat age', async () => {
    await env.sessions.send(sid, { text: 'one' });
    await endTurn(Date.now(), 4, {});
    await endTurn(60_000, 1, {});
    env.tick(120_000);
    const m = env.sessions.measured(sid);
    expect(m).toMatchObject({ turns: 2, ms: 60_000, steps: 5, unmeasuredTurns: 1 });
  });
});
