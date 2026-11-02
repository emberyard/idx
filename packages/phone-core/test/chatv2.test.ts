import { describe, expect, it } from 'vitest';
import { PHONE_CHAT_V2, PHONE_CHAT_LAB_ID, PHONE_REMOTE } from '@idx/protocol/config';
import type { Message, Permission } from '@idx/protocol/schemas';
import { finishedLab } from '@idx/protocol/config';
import { PHONE_LABS_SHIPPED, phoneLabFromSnapshot } from '@idx/protocol/config-phone-v2';
import { allowPath, chatV2On, diffOf, needsHold, riskOf, tail, toolCardsOf } from '../src/index.ts';

const perm = (level?: 'safe' | 'caution' | 'serious'): Permission => ({ id: 'p', tool: 'Bash', input: {}, ...(level ? { risk: { level, reason: 'r' } } : {}) } as unknown as Permission);
const msg = (id: string, parts: Message['parts']): Message => ({ id, sessionId: 's', role: 'assistant', parts, ts: 1 } as Message);

describe('IDX-746 P6: risk on the phone', () => {
  it('maps the judge to low / medium / high; only low waits on Undo, the rest confirm', () => {
    expect(riskOf(perm('safe'))).toBe('low');
    expect(riskOf(perm('caution'))).toBe('medium');
    expect(riskOf(perm('serious'))).toBe('high');
    expect([perm('safe'), perm('caution'), perm('serious')].map(allowPath)).toEqual(['undo', 'confirm', 'confirm']);
    expect([perm('safe'), perm('caution'), perm('serious')].map(needsHold)).toEqual([false, false, true]);
  });
  it('a request the judge did not rate confirms and is never called low', () => {
    expect(riskOf(perm())).toBe('medium');
    expect(allowPath(perm())).toBe('confirm');
    expect(needsHold(perm())).toBe(false);
  });
  it('no phone copy offers "always allow" and Undo waits five seconds', () => {
    const words = (Object.values(PHONE_CHAT_V2.copy) as unknown[]).filter((v): v is string => typeof v === 'string');
    expect(words.filter((w) => /always allow/i.test(w))).toEqual([PHONE_CHAT_V2.copy.highNote]);
    expect(PHONE_CHAT_V2.undoMs).toBe(5000);
    expect(PHONE_CHAT_V2.copy.allow).toBe(PHONE_CHAT_V2.copy.deny.replace('Deny', 'Allow'));
  });
  it('reads only the read-only Labs call, never labs.set', () => {
    const m = PHONE_REMOTE.methods as readonly string[];
    expect(m).toContain('labs.get');
    expect(m).not.toContain('labs.set');
  });
});

describe('shipped phone labs', () => {
  it('the four are finished, so a snapshot that omits them is On and a failed read is Off', () => {
    for (const id of PHONE_LABS_SHIPPED) expect(finishedLab(id)).toBe(true);
    expect(phoneLabFromSnapshot([], 'phone.v2')).toBe(true);
    expect(phoneLabFromSnapshot(null, 'phone.usage')).toBe(false);
    expect(phoneLabFromSnapshot([{ id: 'phone.chat-v2', state: 'off' }], 'phone.chat-v2')).toBe(false);
  });
});

describe('Chat v2 Labs switch', () => {
  const row = (state: string, projects: string[] = []) => [{ id: PHONE_CHAT_LAB_ID, state, projects }];
  it('is Off unless the Mac says On, or Limited to this project; a snapshot that omits the finished row is On', () => {
    expect(chatV2On(null, 'p')).toBe(false);
    expect(chatV2On([], 'p')).toBe(true);
    expect(chatV2On(row('off', ['p']), 'p')).toBe(false);
    expect(chatV2On(row('on'), 'p')).toBe(true);
    expect(chatV2On(row('limited', ['p']), 'p')).toBe(true);
    expect(chatV2On(row('limited', ['q']), 'p')).toBe(false);
    expect(chatV2On(row('limited', ['p']), undefined)).toBe(false);
  });
});

describe('diffs and tool cards', () => {
  it('builds a read-only diff from Edit, MultiEdit and Write inputs', () => {
    const e = diffOf('Edit', { file_path: '/a/b.ts', old_string: 'a\nb', new_string: 'a\nc\nd' })!;
    expect([e.added, e.removed, e.file]).toEqual([3, 2, '/a/b.ts']);
    expect(diffOf('MultiEdit', { file_path: 'x', edits: [{ old_string: '1', new_string: '2' }, { old_string: '3', new_string: '4' }] })).toMatchObject({ added: 2, removed: 2 });
    expect(diffOf('Write', { file_path: 'x', content: 'one\ntwo\n' })).toMatchObject({ added: 2, removed: 0 });
  });
  it('is null for other tools and for inputs that do not fit', () => {
    expect(diffOf('Bash', { command: 'ls' })).toBeNull();
    expect(diffOf('Edit', null)).toBeNull();
    expect(diffOf('Edit', { file_path: 'x' })).toBeNull();
  });
  it('shows the end of a long output and says how much is above', () => {
    expect(tail('a\nb\nc', 2)).toEqual({ lines: ['b', 'c'], hidden: 1 });
    expect(tail('  \n', 2)).toEqual({ lines: [], hidden: 0 });
  });
  it('pairs each tool call with its result: running, done or failed', () => {
    const cards = toolCardsOf([
      msg('1', [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'x' } }, { type: 'tool_use', id: 'b', name: 'Bash', input: {} }, { type: 'tool_use', id: 'c', name: 'Edit', input: { file_path: 'f', old_string: 'o', new_string: 'n' } }]),
      { ...msg('2', [{ type: 'tool_result', id: 'a', output: 'ok', isError: false }, { type: 'tool_result', id: 'c', output: 'bad', isError: true }]), role: 'tool' } as Message,
    ]);
    expect([...cards.values()].map((c) => c.state)).toEqual(['done', 'running', 'failed']);
    expect(cards.get('c')!.diff).not.toBeNull();
  });
});
