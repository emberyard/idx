import { describe, expect, it } from 'vitest';
import { loadClaudeHistory } from '../src/sessions.js';
import type { SessionStoreFns } from '../src/transport.js';

const row = (type: string, uuid: string, content: unknown) => ({ type, uuid, session_id: 'p', parent_tool_use_id: null, message: { role: type, content } });

describe('IDX-221: a turn stopped in the terminal reads back as the quiet "Stopped by you" row', () => {
  it('the CLI note becomes a system notice; the work before it is kept', async () => {
    const fns = {
      getSessionMessages: async () => [
        row('user', 'u1', 'do the long thing'),
        row('assistant', 'a1', [{ type: 'text', text: 'on it' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 9' } }]),
        row('user', 'u2', [{ type: 'tool_result', tool_use_id: 't1', content: '[Request interrupted by user for tool use]', is_error: true }]),
        row('user', 'u3', [{ type: 'text', text: '[Request interrupted by user]' }]),
      ],
    } as unknown as SessionStoreFns;
    const { messages } = await loadClaudeHistory('p', 's1', { fns, now: () => 1 });
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'system']);
    expect(messages.at(-1)?.parts).toEqual([{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }]);
    expect(JSON.stringify(messages.filter((m) => m.role === 'user'))).not.toContain('Request interrupted');
  });
});
