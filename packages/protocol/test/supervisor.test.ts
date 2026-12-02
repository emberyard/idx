import { describe, expect, it } from 'vitest';
import { SUPERVISOR, resolveSupervisorLimit, supervisorRuleOn } from '../src/config-supervisor.js';
import { costFacts, failedRun, repeatedCall, stableJson, superviseChat, type SupervisorInput } from '../src/supervisor.js';

type Msgs = SupervisorInput['messages'];
const NOW = 10_000_000;
const user = (ts: number) => ({ role: 'user' as const, ts, parts: [{ type: 'text' as const, text: 'go' }] });
const call = (ts: number, name: string, input: unknown, id = `t${ts}`) => ({ role: 'assistant' as const, ts, parts: [{ type: 'tool_use' as const, id, name, input }] });
const result = (ts: number, isError: boolean, id = `t${ts}`) => ({ role: 'user' as const, ts, parts: [{ type: 'tool_result' as const, id, output: 'x', isError }] });
// IDX-1519: a reply's own cost (the chat's cost is the sum of these, each once); `total` is the running total the CLI reported with it.
const usage = (ts: number, cost: number, total = cost) => ({ role: 'assistant' as const, ts, parts: [{ type: 'usage' as const, inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: cost, totalCostUsd: total, totalTokens: 2 }] });
const base = (messages: Msgs, over: Partial<SupervisorInput> = {}): SupervisorInput => ({
  sessionId: 's1', who: 'Claude', working: true, messages, lastEventAt: NOW - 1000, budgetUsd: null, off: [], limits: {}, now: NOW, ...over,
});

describe('supervisor rules', () => {
  it('stableJson ignores key order', () => {
    expect(stableJson({ a: 1, b: { d: 2, c: 3 } })).toBe(stableJson({ b: { c: 3, d: 2 }, a: 1 }));
  });

  it('flags a loop: the same tool with the same input N times', () => {
    const m: Msgs = [user(1), ...[2, 3, 4, 5].map((t) => call(t, 'Read', { path: '/a', n: 1 }))];
    const r = superviseChat(base(m));
    expect(r.flags.map((f) => f.rule)).toEqual(['loop']);
    expect(r.flags[0]!.text).toContain('Read');
    expect(r.stats.repeatCalls).toBe(4);
  });

  it('does not flag different inputs or too few repeats', () => {
    expect(superviseChat(base([user(1), ...[2, 3, 4, 5].map((t) => call(t, 'Read', { path: `/a${t}` }))])).flags).toEqual([]);
    expect(superviseChat(base([user(1), ...[2, 3, 4].map((t) => call(t, 'Read', { path: '/a' }))])).flags).toEqual([]);
  });

  it('counts calls only in the current turn', () => {
    const old = [2, 3, 4, 5].map((t) => call(t, 'Read', { p: 1 }));
    expect(superviseChat(base([user(1), ...old, user(6), call(7, 'Read', { p: 1 })])).flags).toEqual([]);
  });

  it('flags failing: N failed tool results in a row; a success resets the run', () => {
    const fails: Msgs = [user(1), result(2, true), result(3, true), result(4, true)];
    expect(superviseChat(base(fails)).flags.map((f) => f.rule)).toEqual(['failing']);
    expect(failedRun([...fails, result(5, false)]).run).toBe(0);
    expect(failedRun([result(2, false), result(3, true), result(4, true)]).run).toBe(2);
  });

  it('flags stuck from the newest stored row and the session clock', () => {
    const quiet = superviseChat(base([user(1)], { lastEventAt: NOW - 11 * 60_000, now: NOW }));
    expect(quiet.flags.map((f) => f.rule)).toEqual(['stuck']);
    expect(quiet.flags[0]!.since).toBe(NOW - 11 * 60_000 + 10 * 60_000);
    // A recent row counts as progress.
    expect(superviseChat(base([user(NOW - 60_000)], { lastEventAt: NOW - 11 * 60_000 })).flags).toEqual([]);
  });

  it('flags nothing for a chat that is not working', () => {
    expect(superviseChat(base([user(1)], { working: false, lastEventAt: 1 })).flags).toEqual([]);
  });

  it('flags the budget only when a budget is set and the cost is measured', () => {
    const m: Msgs = [user(NOW - 5000), usage(NOW - 1000, 6)];
    expect(superviseChat(base(m, { budgetUsd: 5 })).flags.map((f) => f.rule)).toEqual(['budget']);
    expect(superviseChat(base(m, { budgetUsd: null })).flags).toEqual([]);
    expect(superviseChat(base(m, { budgetUsd: 7 })).flags).toEqual([]);
    // A CLI that reports no cost is not measured, never zero.
    const none = superviseChat(base([user(NOW - 5000)], { budgetUsd: 5 }));
    expect(none.flags).toEqual([]);
    expect(none.stats.costUsd).toBeNull();
  });

  it('burn rate needs two reports far enough apart', () => {
    expect(costFacts([usage(NOW - 1000, 1)], NOW).perHour).toBeNull();
    expect(costFacts([usage(NOW - 30_000, 1), usage(NOW - 1000, 1.5)], NOW).perHour).toBeNull();
    const r = costFacts([usage(NOW - 10 * 60_000, 1), usage(NOW - 5 * 60_000, 2)], NOW);
    expect(r.cost).toBe(3);
    expect(r.perHour).toBeCloseTo(24, 5); // the second reply's $2 over the 5 minutes since the first
  });

  it('IDX-1519: the chat cost counts each reply once, from the ledger figure when the host has one', () => {
    // A resumed Claude chat: the CLI restored a total of 9.7 and the old driver booked it whole as that reply's cost.
    const resumed: Msgs = [user(NOW - 9000), usage(NOW - 4000, 9.7, 9.7), usage(NOW - 3000, 10.1, 10.1), usage(NOW - 1000, 7.6, 17.7)];
    expect(costFacts(resumed, NOW, 'claude').cost).toBeCloseTo(17.7, 6);
    expect(costFacts(resumed, NOW, 'grok').cost).toBeCloseTo(27.4, 6); // another agent's totals are its own sum: stored costs stand
    expect(costFacts(resumed, NOW, 'claude', 12.5).cost).toBe(12.5); // the host's whole-chat figure wins over a window
    expect(costFacts(resumed, NOW, 'claude', null).cost).toBeNull();
    const flags = superviseChat(base(resumed, { agent: 'claude', budgetUsd: 20 })).flags;
    expect(flags).toEqual([]); // 17.7 spent, not the 27.4 the stored costs add up to
    expect(superviseChat(base(resumed, { agent: 'claude', budgetUsd: 15 })).flags.map((f) => f.rule)).toEqual(['budget']);
  });

  it('honours off switches and thresholds', () => {
    const m: Msgs = [user(1), ...[2, 3, 4, 5].map((t) => call(t, 'Bash', { c: 'ls' }))];
    expect(superviseChat(base(m, { off: ['loop'] })).flags).toEqual([]);
    expect(superviseChat(base(m, { limits: { loop: 5 } })).flags).toEqual([]);
    expect(superviseChat(base(m, { limits: { loop: 3 } })).flags.map((f) => f.rule)).toEqual(['loop']);
    // Out-of-range stored values fall back to the default.
    expect(resolveSupervisorLimit('loop', 1)).toBe(SUPERVISOR.rules.loop.defaultValue);
    expect(resolveSupervisorLimit('loop', 2.5)).toBe(SUPERVISOR.rules.loop.defaultValue);
    expect(supervisorRuleOn('stuck', ['loop'])).toBe(true);
  });

  it('only the newest loopWindow calls are compared', () => {
    const calls = [...Array.from({ length: 4 }, (_, i) => call(2 + i, 'Read', { p: 1 })), ...Array.from({ length: SUPERVISOR.loopWindow }, (_, i) => call(10 + i, 'Edit', { p: i }))];
    expect(repeatedCall(calls).n).toBe(1);
  });

  it('carries the time ledger split into the stats', () => {
    const r = superviseChat(base([user(1)], { agentMs: 5000, waitMs: 2000 }));
    expect(r.stats.agentMs).toBe(5000);
    expect(r.stats.waitMs).toBe(2000);
  });
});
