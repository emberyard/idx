import { describe, expect, it } from 'vitest';
import { FINISH_NOTICE, OPEN_CHAT_ASK } from '@idx/protocol/config';
import { type OpenChatDeps, TypingWatch, openChatOrNotify } from './open-chat-ask';

/** ticket 1879: an agent's "show this chat" never jumps in front of someone typing or working elsewhere. */

const key = (k: string, more: Partial<{ type: string; meta: boolean; control: boolean }> = {}) => ({ type: 'keyDown', key: k, meta: false, control: false, ...more });

function rig(o: { inFront?: boolean; typed?: boolean } = {}) {
  const opened: unknown[] = [];
  const notices: Array<{ copy: { title: string; body: string }; onClick: () => void; id: string }> = [];
  const deps: OpenChatDeps = {
    inFront: () => o.inFront ?? true,
    typedWithin: () => o.typed ?? false,
    open: (a) => { opened.push(a); },
    notify: (copy, onClick, opts) => { notices.push({ copy, onClick, id: opts.id }); },
    name: async () => 'Fix the build',
  };
  return { deps, opened, notices };
}
const ask = { projectId: 'p1', sessionId: 's1' };

describe('openChatOrNotify', () => {
  it('opens as before when the app is in front and nobody is typing', async () => {
    const r = rig();
    expect(await openChatOrNotify(ask, r.deps)).toBe('opened');
    expect(r.opened).toEqual([ask]);
    expect(r.notices).toEqual([]);
  });
  it.each([['typing', { typed: true }], ['another app in front', { inFront: false }]])('%s: one notice, nothing switched, and its click opens the chat', async (_n, o) => {
    const r = rig(o);
    expect(await openChatOrNotify(ask, r.deps)).toBe('noticed');
    expect(r.opened).toEqual([]);
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toMatchObject({ id: FINISH_NOTICE.noticeId('s1'), copy: { title: OPEN_CHAT_ASK.copy.title('Fix the build'), body: OPEN_CHAT_ASK.copy.body } });
    r.notices[0]!.onClick();
    expect(r.opened).toEqual([ask]);
  });
});

describe('TypingWatch', () => {
  it('counts typing keys for the last few seconds, not commands, bare modifiers or key ups', () => {
    let now = 1000;
    const w = new TypingWatch(() => now);
    w.note(key('Shift'));
    w.note(key('k', { meta: true }));
    w.note(key('a', { type: 'keyUp' }));
    expect(w.typedWithin(OPEN_CHAT_ASK.recentTypingMs)).toBe(false);
    w.note(key('a'));
    now += OPEN_CHAT_ASK.recentTypingMs;
    expect(w.typedWithin(OPEN_CHAT_ASK.recentTypingMs)).toBe(true);
    now += 1;
    expect(w.typedWithin(OPEN_CHAT_ASK.recentTypingMs)).toBe(false);
    w.note(key('v', { meta: true }));
    expect(w.typedWithin(OPEN_CHAT_ASK.recentTypingMs)).toBe(true);
  });
});
