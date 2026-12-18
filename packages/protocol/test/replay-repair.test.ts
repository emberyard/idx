import { describe, expect, it } from 'vitest';
import { repairReplays } from '../src/replay-repair.js';
import type { Message } from '../src/schemas/entities.js';

const REPLY = 'The build passes and the three failing tests were fixed by awaiting the store write.';
const msg = (id: string, role: Message['role'], parts: Message['parts'], ts: number): Message => ({ id, sessionId: 's', role, parts, ts }) as Message;
const text = (t: string) => ({ type: 'text' as const, text: t });

describe('IDX-953 the repair that hides replayed rows is shared with the phone apps', () => {
  it('a chat with no sign of a replay is returned as the same array', () => {
    const raw = [msg('u1', 'user', [text('hello')], 1), msg('a1', 'assistant', [text(REPLY)], 2)];
    expect(repairReplays(raw)).toEqual({ messages: raw, hidden: 0, firstHiddenId: null });
    expect(repairReplays(raw).messages).toBe(raw);
  });

  it('a prompt read back from the CLI file, a repeated step and a repeated reply show once; markers never show', () => {
    const raw: Message[] = [
      msg('u1', 'user', [text('fix the tests')], 1),
      msg('a1', 'assistant', [{ type: 'tool_use', id: 'call-1', name: 'Bash', input: { command: 'ls' } }, text(REPLY)], 2),
      msg('u2', 'user', [text('thanks')], 3),
      // the CLI replays the first turn into the second
      msg('gemini-file:u1', 'user', [text('fix the tests')], 4),
      msg('a2', 'assistant', [{ type: 'tool_use', id: 'call-1', name: 'Bash', input: { command: 'ls' } }, text(`[Thought: true]${REPLY}`)], 5),
    ];
    const out = repairReplays(raw);
    expect(out.hidden).toBe(2);
    expect(out.messages.map((m) => m.id)).toEqual(['u1', 'a1', 'u2']);
    expect(out.firstHiddenId).toBe('gemini-file:u1');
  });
});

describe('IDX-1825 the CLI stand-in for an old picture is not a message', () => {
  const PH = '[Binary content omitted from previous turn to conserve memory]';
  it('a read-back row that holds only the stand-in is hidden, and its divider goes when everything under it is a replay', () => {
    const raw: Message[] = [
      msg('u1', 'user', [text('look at this')], 1),
      msg('a1', 'assistant', [text(REPLY)], 2),
      msg('sync', 'system', [{ type: 'synced', count: 2 } as never], 5),
      msg('gemini-file:p1', 'user', [text(PH)], 5),
      msg('gemini-file:a2', 'assistant', [text(REPLY)], 5),
    ];
    const out = repairReplays(raw);
    expect(out.messages.map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(out.hidden).toBe(3);
  });

  it('a chat sent by IDX with real words in a read-back row is left alone', () => {
    const raw = [msg('u1', 'user', [text('hello')], 1), msg('gemini-file:p1', 'user', [text(`new words ${PH}`)], 2)];
    expect(repairReplays(raw).messages).toBe(raw);
  });
});
