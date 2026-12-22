import { describe, expect, it } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { applySessionEvent, usePhone } from './store';

describe('IDX-1870 a page read mid-turn', () => {
  it('a later delta continues the partial row, not a second bubble', () => {
    const row: Message = { id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'Hel' }], ts: 1, partial: true };
    const state = { ...usePhone.getState(), chats: { s1: { messages: [row], pending: [], streaming: {}, loaded: true } } };
    const chat = applySessionEvent(state, 's1', { type: 'delta', messageId: 'a1', kind: 'text', text: 'lo' }).chats!['s1']!;
    expect(chat.messages[0]!.parts).toEqual([{ type: 'text', text: 'Hello' }]);
    expect(chat.streaming).toEqual({});
  });
});
