import { describe, expect, it } from 'vitest';
import { Activity, Message, Part, SessionEvent } from '../src/schemas/index.js';

describe('IDX-62 agent activity schemas', () => {
  it('accepts task, notice and context parts', () => {
    const task = { type: 'task', taskId: 'a2f', toolUseId: 'toolu_1', taskType: 'local_agent', subagentType: 'Explore',
      description: 'List files', status: 'running', background: false, startedAt: 1, tokens: 29498, toolUses: 1, lastTool: 'Bash' };
    expect(Part.safeParse(task).success).toBe(true);
    expect(Part.safeParse({ ...task, status: 'working' }).success).toBe(false);
    expect(Part.safeParse({ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 9000, postTokens: 1200 }).success).toBe(true);
    expect(Part.safeParse({ type: 'notice', kind: 'other', title: 'x' }).success).toBe(false);
    expect(Part.safeParse({ type: 'context', usedTokens: 1, maxTokens: 200000, percentage: 0.5 }).success).toBe(true);
  });

  it('carries the parent tool call of a subagent step', () => {
    const m = { id: 'm1', sessionId: 's', role: 'assistant', parts: [], ts: 1, parentToolUseId: 'toolu_1' };
    expect(Message.parse(m).parentToolUseId).toBe('toolu_1');
  });

  it('has a transient activity event', () => {
    expect(Activity.safeParse({ kind: 'retry', attempt: 2, maxRetries: 10, delayMs: 500 }).success).toBe(true);
    expect(SessionEvent.safeParse({ type: 'activity', activity: { kind: 'compacting' } }).success).toBe(true);
    expect(SessionEvent.safeParse({ type: 'activity', activity: { kind: 'sleeping' } }).success).toBe(false);
  });
});
