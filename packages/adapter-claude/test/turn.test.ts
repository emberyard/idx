import { describe, expect, it } from 'vitest';
import { classify, endsWithQuestion, TurnTracker } from '../src/turn.js';
import { errorResult, result } from './fixtures/builders.js';

const ctx = { interrupted: false, durationMs: 192_000, summaryId: 'turn:x', sessionId: 'idx-s1', now: 5 };

describe('turn', () => {
  it('detects trailing questions, ignoring markdown wrappers', () => {
    expect(endsWithQuestion('Which DB should I use?')).toBe(true);
    expect(endsWithQuestion('**Proceed?**  ')).toBe(true);
    expect(endsWithQuestion('Done.')).toBe(false);
  });
  it('classifies per spec §6', () => {
    const base = { interrupted: false, lastText: 'Done.', assistantError: undefined };
    expect(classify(result(), base)).toEqual({ status: 'done', attention: 'done' });
    expect(classify(result(), { ...base, lastText: 'Shall I continue?' })).toEqual({ status: 'needs_you', attention: 'question' });
    expect(classify(errorResult(['boom']), base)).toEqual({ status: 'error', attention: 'error', detail: 'boom' });
    expect(classify(result(), { ...base, assistantError: 'rate_limit' })).toEqual({ status: 'error', attention: 'error', detail: 'rate_limit' });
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
  it('emits no summary for tool-free turns and resets between turns', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'toolUse', id: 'a', name: 'Bash', input: {} });
    t.finish(result(), ctx);
    expect(t.finish(result(), ctx).summary).toBeUndefined();
  });
  it('uses only text after the last tool call for question detection', () => {
    const t = new TurnTracker();
    t.observe({ kind: 'assistantText', text: 'Should I look?' });
    t.observe({ kind: 'toolUse', id: 'a', name: 'Read', input: {} });
    t.observe({ kind: 'assistantText', text: 'Fixed it.' });
    expect(t.finish(result(), ctx).outcome.status).toBe('done');
  });
});
