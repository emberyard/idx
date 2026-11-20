import { describe, expect, it } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { workingLine } from './screens/Chat';

function msg(id: string, role: Message['role'], ts: number, extra: Partial<Message> = {}): Message {
  const parts = role === 'assistant'
    ? [{ type: 'tool_use' as const, id: 't', name: 'Edit', input: { file_path: 'Usage.tsx' } }]
    : [{ type: 'text' as const, text: 'go' }];
  return { id, sessionId: 's', role, parts, ts, ...extra };
}

describe('workingLine', () => {
  it('keeps the running step when a later line is only queued', () => {
    const now = 120_000;
    const line = workingLine([
      msg('u', 'user', 60_000),
      msg('a', 'assistant', 70_000),
      msg('q', 'user', 110_000, { queued: true }),
    ], now);
    expect(line).toContain('Usage.tsx');
    expect(line).toContain('1m');
    expect(line).not.toContain('10s');
  });

  it('names the running step in present tense, and not a step that already has its result', () => {
    const msgs = [msg('u', 'user', 60_000), msg('a', 'assistant', 70_000)];
    expect(workingLine(msgs, 120_000)).toContain('Editing Usage.tsx');
    expect(workingLine(msgs, 120_000)).not.toContain('Edited');
    const done = new Map([['t', { isError: false, output: 'ok' }]]);
    expect(workingLine(msgs, 120_000, undefined, done)).not.toContain('Usage.tsx');
  });
});
