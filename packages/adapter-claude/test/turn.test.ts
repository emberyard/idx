import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cacheTtlOf, classify, TurnTracker, turnDurationMs } from '../src/turn.js';
import { errorResult, result } from './fixtures/builders.js';

const ctx = { interrupted: false, durationMs: 192_000, summaryId: 'turn:x', sessionId: 'idx-s1', now: 5 };

describe('turn', () => {
  it('classifies per spec §6', () => {
    const base = { interrupted: false, assistantError: undefined };
    expect(classify(result(), base)).toEqual({ status: 'done', attention: 'done' });
    expect(classify(errorResult(['boom']), base)).toEqual({ status: 'error', attention: 'error', detail: 'boom' });
    expect(classify(result(), { ...base, assistantError: 'rate_limit' })).toEqual({ status: 'error', attention: 'error', detail: 'rate_limit' });
    // ticket 1865: the sign-in refusal keeps its own words, whatever error code comes beside it.
    const refusal = 'This session belongs to another account, so nothing was sent.';
    expect(classify({ ...result(), is_error: true, result: refusal } as ReturnType<typeof result>, { ...base, assistantError: 'unknown' })).toEqual({ status: 'error', attention: 'error', detail: refusal });
    // A turn cut by Send now can end with no text: still a finished turn, never a crash.
    expect(classify({ ...result(), result: undefined } as unknown as ReturnType<typeof result>, base)).toEqual({ status: 'done', attention: 'done' });
    // An answer that talks about the refusal is a finished turn, not a failed one.
    expect(classify({ ...result(), result: 'The CLI says "This session belongs to another account"; add --allow-account-switch to go on.' } as ReturnType<typeof result>, base)).toEqual({ status: 'done', attention: 'done' });
    expect(classify(errorResult(['x']), { ...base, interrupted: true })).toEqual({ status: 'idle' });
  });
  it('folds tools into worked{durationMs,toolCount} and successful file edits into files_changed', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'toolUse', id: 'a', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } });
    t.observe({ kind: 'toolUse', id: 'b', name: 'Bash', input: { command: 'ls' } });
    t.observe({ kind: 'toolUse', id: 'c', name: 'Write', input: { file_path: '/p/c.ts', content: 'x' } });
    t.observe({ kind: 'toolResult', id: 'a', isError: false, toolUseResult: undefined });
    t.observe({ kind: 'toolResult', id: 'b', isError: false, toolUseResult: undefined });
    t.observe({ kind: 'toolResult', id: 'c', isError: true, toolUseResult: undefined });
    t.observe({ kind: 'assistantText', text: 'All set.' });
    const { summary, outcome } = t.finish(result(), ctx);
    expect(summary).toEqual({ id: 'turn:x', sessionId: 'idx-s1', role: 'system', ts: 5, parts: [
      { type: 'worked', durationMs: 192_000, toolCount: 3 },
      { type: 'files_changed', files: [{ path: '/p/a.ts', add: 1, del: 1 }] },
    ] });
    expect(outcome).toEqual({ status: 'done', attention: 'done' });
  });
  it('IDX-1495: a background worker\'s edits never land on the lead\'s reply; a foreground subagent\'s still do', () => {
    const t = new TurnTracker();
    const edit = (id: string, path: string, parent: string) => {
      t.observe({ kind: 'toolUse', id, name: 'Write', input: { file_path: path, content: 'x' }, sub: true, parent });
      t.observe({ kind: 'toolResult', id, isError: false, toolUseResult: undefined, sub: true });
    };
    // Turn 1: the lead starts a background worker (run_in_background) and a foreground one; the CLI also reports a third as backgrounded.
    t.observe({ kind: 'toolUse', id: 'bg', name: 'Agent', input: { description: 'IDX-1477 secret value leak', prompt: 'p', run_in_background: true } });
    t.observe({ kind: 'toolUse', id: 'fg', name: 'Agent', input: { description: 'Review', prompt: 'p' } });
    t.observe({ kind: 'toolUse', id: 'moved', name: 'Agent', input: { description: 'Moved', prompt: 'p' } });
    t.observe({ kind: 'task', part: { type: 'task', taskId: 't3', taskType: 'local_agent', description: 'Moved', status: 'running', background: true, startedAt: 1, toolUseId: 'moved' } });
    edit('w1', '/wt/secret/test/fixtures/fake-vault.mjs', 'bg');
    edit('w2', '/p/src/review.ts', 'fg');
    edit('w3', '/wt/moved/STATUS.log', 'moved');
    const first = t.finish(result(), ctx).summary;
    expect(first?.parts.find((p) => p.type === 'files_changed')).toEqual({ type: 'files_changed', files: [{ path: '/p/src/review.ts', add: 1, del: 0 }] });
    // Turn 2: the lead continues on its own while the worker started in turn 1 keeps writing in its worktree.
    t.observe({ kind: 'toolUse', id: 'own', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } });
    t.observe({ kind: 'toolResult', id: 'own', isError: false, toolUseResult: undefined });
    edit('w4', '/wt/secret/host/test/toolbox-secret.test.ts', 'bg');
    edit('w5', '/wt/other/x.ts', 'unknown-parent');
    const second = t.finish(result(), ctx).summary;
    expect(second?.parts.find((p) => p.type === 'files_changed')).toEqual({ type: 'files_changed', files: [{ path: '/p/a.ts', add: 1, del: 1 }] });
  });
  it('emits no summary for tool-free turns and resets between turns', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'toolUse', id: 'a', name: 'Bash', input: {} });
    t.finish(result(), ctx);
    expect(t.finish(result(), ctx).summary).toBeUndefined();
  });
  it('IDX-496: a REAL result (claude 2.1.295 capture) keeps cache read / write and thinking tokens apart, input stays the whole prompt', () => {
    const cap = JSON.parse(readFileSync(new URL('./fixtures/claude-2.1.295-result-usage.json', import.meta.url), 'utf8')) as { usage: never; modelUsage: never; total_cost_usd: number };
    const part = new TurnTracker().finish(result({ usage: cap.usage, modelUsage: cap.modelUsage, total_cost_usd: cap.total_cost_usd }), ctx).summary?.parts[0];
    expect(part).toMatchObject({ type: 'usage', inputTokens: 2 + 10873 + 55296, outputTokens: 4, cacheReadTokens: 10873, cacheWriteTokens: 55296, reasoningTokens: 0, costUsd: 0.01117 });
    expect(part).not.toHaveProperty('fastMode'); // speed "standard"
    // A result that does not carry a cache key leaves it out (never 0).
    expect(new TurnTracker().finish(result({ usage: { input_tokens: 5, output_tokens: 1 } as never }), ctx).summary?.parts[0]).not.toHaveProperty('cacheReadTokens');
    expect(new TurnTracker().finish(result({ usage: { input_tokens: 5, output_tokens: 1, speed: 'fast' } as never }), ctx).summary?.parts[0]).toMatchObject({ fastMode: true });
  });
  it('IDX-626: the cache lifetime comes from the CLI\'s own cache_creation split (real 2.1.295 capture = 1h); no split, or nothing written, leaves it out', () => {
    const cap = JSON.parse(readFileSync(new URL('./fixtures/claude-2.1.295-result-usage.json', import.meta.url), 'utf8')) as { usage: never; modelUsage: never; total_cost_usd: number };
    expect(new TurnTracker().finish(result({ usage: cap.usage, modelUsage: cap.modelUsage, total_cost_usd: cap.total_cost_usd }), ctx).summary?.parts[0]).toMatchObject({ cacheTtl: '1h' });
    expect(cacheTtlOf({ ephemeral_5m_input_tokens: 120, ephemeral_1h_input_tokens: 0 })).toBe('5m');
    expect(cacheTtlOf({ ephemeral_5m_input_tokens: 120, ephemeral_1h_input_tokens: 900 })).toBe('5m'); // both written: the shorter (a countdown must not over-promise)
    expect(cacheTtlOf({ ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 })).toBeUndefined(); // a read-only turn wrote nothing
    expect(cacheTtlOf(undefined)).toBeUndefined();
    expect(cacheTtlOf({ ephemeral_1h_input_tokens: 'lots' })).toBeUndefined();
    expect(new TurnTracker().finish(result({ usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 9 } as never }), ctx).summary?.parts[0]).not.toHaveProperty('cacheTtl');
  });
  it('IDX-101: a reply ending in "?" (plain, bold, after tools) finishes as done, never waiting on you', () => {
    for (const text of ['Shall I continue?', '**Want me to proceed?**  ', 'Which DB should I use?']) {
      const t = new TurnTracker();
      t.observe({ kind: 'toolUse', id: 'a', name: 'Read', input: {} });
      t.observe({ kind: 'assistantText', text });
      expect(t.finish(result(), ctx).outcome).toEqual({ status: 'done', attention: 'done' });
    }
  });
  it('IDX-30: carries the turn\'s tokens, time and cost (turn = delta of the CLI\'s running total) in a usage part', () => {
    const t = new TurnTracker();
    const usage = { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 5000, cache_creation_input_tokens: 800 } as never;
    const model = (inT: number, outT: number) => ({ m: { inputTokens: inT, outputTokens: outT, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0, contextWindow: 1, maxOutputTokens: 1 } });
    const first = t.finish(result({ usage, total_cost_usd: 0.05, modelUsage: model(7000, 300) }), ctx).summary;
    expect(first?.parts).toEqual([{ type: 'usage', inputTokens: 7000, outputTokens: 300, cacheReadTokens: 5000, cacheWriteTokens: 800, durationMs: 192_000, cliDurationMs: 1200, costUsd: 0.05, totalCostUsd: 0.05, totalTokens: 7300, model: 'm' }]); // IDX-662: the CLI's own time beside IDX's clock
    const second = t.finish(result({ usage, total_cost_usd: 0.08, modelUsage: model(15000, 700) }), ctx).summary;
    expect(second?.parts[0]).toMatchObject({ type: 'usage', costUsd: 0.03, totalCostUsd: 0.08, totalTokens: 15700 });
    // A result without usage numbers (crash/startup error) adds nothing.
    expect(t.finish(result(), ctx).summary).toBeUndefined();
  });
  it('IDX-505: a many-step turn carries its call count and the LAST call\'s prompt (what the context meter reads); a one-step turn carries neither calls', () => {
    const t = new TurnTracker();
    const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 300_000, cache_creation_input_tokens: 2000 } as never;
    t.noteCall({ input_tokens: 5, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 100 });
    t.noteCall({ input_tokens: 8, cache_read_input_tokens: 111_000, cache_creation_input_tokens: 900 });
    expect(t.finish(result({ usage, num_turns: 36 } as never), ctx).summary?.parts[0]).toMatchObject({ type: 'usage', inputTokens: 302_010, calls: 36, lastInputTokens: 111_908 });
    // reset per turn; one step: no `calls`
    const one = t.finish(result({ usage, num_turns: 1 } as never), ctx).summary?.parts[0];
    expect(one).not.toHaveProperty('calls');
    expect(one).not.toHaveProperty('lastInputTokens');
  });
  it('IDX-404: the running figures come only from the stream usage the API sent; output of finished calls adds up, the open call replaces; reset per turn', () => {
    const t = new TurnTracker();
    // wrong shapes report nothing (no guess)
    expect(t.noteStream(undefined)).toBeUndefined();
    expect(t.noteStream({ type: 'message_start', message: { id: 'm' } })).toBeUndefined();
    expect(t.noteStream({ type: 'message_delta', usage: { output_tokens: 'many' } })).toBeUndefined();
    expect(t.noteStream({ type: 'message_delta', usage: { output_tokens: -4 } })).toBeUndefined();
    expect(t.noteStream({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } })).toBeUndefined();
    expect(t.noteStream({ type: 'message_start', message: { usage: { input_tokens: 6, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 94 } } })).toEqual({ inputTokens: 20_100 });
    expect(t.noteStream({ type: 'message_delta', usage: { output_tokens: 120 } })).toEqual({ inputTokens: 20_100, outputTokens: 120 });
    expect(t.noteStream({ type: 'message_delta', usage: { output_tokens: 150 } })).toEqual({ inputTokens: 20_100, outputTokens: 150 });
    // the next call: its prompt is the new context, the turn's output keeps what the first call wrote
    expect(t.noteStream({ type: 'message_start', message: { usage: { input_tokens: 4, cache_read_input_tokens: 21_000 } } })).toEqual({ inputTokens: 21_004, outputTokens: 150 });
    expect(t.noteStream({ type: 'message_delta', usage: { output_tokens: 30 } })).toEqual({ inputTokens: 21_004, outputTokens: 180 });
    t.finish(result(), ctx);
    expect(t.noteStream({ type: 'message_delta', usage: { output_tokens: 7 } })).toEqual({ outputTokens: 7 });
  });
  it('IDX-155: the usage part names the model that answered the turn (main thread), else the busiest in modelUsage', () => {
    const usage = { input_tokens: 10, output_tokens: 5 } as never;
    const mu = (out: Record<string, number>) => Object.fromEntries(Object.entries(out).map(([id, o]) => [id, { inputTokens: 1, outputTokens: o, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0, contextWindow: 1, maxOutputTokens: 1 }]));
    const t = new TurnTracker();
    t.noteModel('model-a-1');
    t.noteModel('<synthetic>');
    t.noteModel('model-b-2');
    expect(t.finish(result({ usage, modelUsage: mu({ small: 900, 'model-b-2': 5 }) }), ctx).summary?.parts[0]).toMatchObject({ model: 'model-b-2' });
    // Reset per turn: without an assistant model the busiest model of the result is used.
    expect(t.finish(result({ usage, modelUsage: mu({ small: 3, big: 40 }) }), ctx).summary?.parts[0]).toMatchObject({ model: 'big' });
    // Nothing known: no model field at all.
    expect(t.finish(result({ usage, modelUsage: {} }), ctx).summary?.parts[0]).not.toHaveProperty('model');
  });
});

describe('turnDurationMs (ticket 1547)', () => {
  it('counts from the start IDX saw, never from a missing one (that was now minus 0, the whole Unix time)', () => {
    expect(turnDurationMs(1_000, 4_000, 9_999)).toBe(3_000);
    expect(turnDurationMs(0, 0, undefined)).toBe(0);
    expect(turnDurationMs(undefined, 1_796_025_027_898, undefined)).toBe(0);
    expect(turnDurationMs(undefined, 1_796_025_027_898, 12_345.6)).toBe(12_346);
    expect(turnDurationMs(5_000, 4_000, undefined)).toBe(0);
  });
});
