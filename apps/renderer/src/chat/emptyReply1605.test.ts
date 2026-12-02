import { describe, expect, it } from 'vitest';
import { EMPTY_REPLIES } from '#config';
import type { Message } from '../host/rpc';
import { buildTimeline } from './timeline';

// IDX-1605: the whole reply to an automatic notice is an empty acknowledgement: one quiet "Continued on its own" row, never an answer.
const m = (id: string, role: Message['role'], parts: Message['parts'], ts: number): Message => ({ id, sessionId: 's1', role, parts, ts } as Message);
const turn = (reply: Message['parts']): Message[] => [
  m('u1', 'user', [{ type: 'text', text: 'go' }], 1),
  m('a1', 'assistant', [{ type: 'text', text: 'done' }], 2),
  m('w1', 'system', [{ type: 'worked', durationMs: 5, toolCount: 0 }], 2),
  m('a2', 'assistant', reply, 3),
];
const kinds = (msgs: Message[]) => buildTimeline(msgs, false).map((i) => i.kind);

describe('IDX-1605 empty acknowledgements', () => {
  it('the list and the rule', () => {
    expect(EMPTY_REPLIES.isEmpty('No response requested.')).toBe(true);
    expect(EMPTY_REPLIES.isEmpty('  ')).toBe(true);
    expect(EMPTY_REPLIES.isEmpty('No response requested. Also the build failed')).toBe(false);
  });
  it('a reply with no prompt of its own folds into one quiet row that opens to the text', () => {
    const items = buildTimeline(turn([{ type: 'text', text: 'No response requested.' }]), false);
    const last = items.at(-1)!;
    expect(last.kind).toBe('notice');
    expect(last.kind === 'notice' && last.part.title).toBe('Continued on its own');
    expect(last.kind === 'notice' && last.part.detail).toBe('No response requested.');
    expect(items.some((i) => i.kind === 'text' && i.text.includes('No response'))).toBe(false);
  });
  it('a reply to a message the person sent is never hidden', () => {
    const msgs = [m('u1', 'user', [{ type: 'text', text: 'go' }], 1), m('a1', 'assistant', [{ type: 'text', text: 'No response requested.' }], 2)];
    expect(kinds(msgs)).toContain('text');
  });
  it('a reply with any other text or a tool step is never hidden', () => {
    expect(kinds(turn([{ type: 'text', text: 'No response requested. The build failed.' }]))).toContain('text');
    expect(kinds(turn([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }, { type: 'text', text: 'No response requested.' }])).filter((k) => k === 'notice')).toHaveLength(0);
  });
});

describe('IDX-1605 the account-switch thinking notice is one quiet line', () => {
  it('reads in plain words, never as an error, with the CLI text in the detail', () => {
    const msgs = [m('u1', 'user', [{ type: 'text', text: 'go' }], 1), m('n1', 'system', [{ type: 'notice', kind: 'error', tone: 'error', title: "Claude can't use thinking from another organization" }], 2)];
    const row = buildTimeline(msgs, false).find((i) => i.kind === 'notice');
    expect(row?.kind === 'notice' && row.part.title).toBe('Switched account: earlier private reasoning cannot be reused. The chat continues.');
    expect(row?.kind === 'notice' && row.part.tone).toBe('info');
    expect(row?.kind === 'notice' && row.part.detail).toContain("can't use thinking from another organization");
  });
});
