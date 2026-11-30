import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Message, Permission, Project, Session, SessionEvent, Snooze } from '@idx/protocol/schemas';
import { CATCH_UP_KEY, NO_SAFETY, applySessionEvent, catchUpRows, catchUpSince, chatsOf, keepLists, onProject, onProjectRemoved, prependChat, restoreLists, setChat, splitSnoozed, usePhone, type PhoneState } from './store';

const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'a', kind: 'claude', title: id, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
} as Session);
const msg = (id: string, text = id): Message => ({ id, sessionId: 's1', role: 'assistant', ts: 1, parts: [{ type: 'text', text }] });

function reset(over: Partial<PhoneState> = {}): void {
  usePhone.setState({
    conn: 'online', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {},
    safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: null, loadFailed: null, fromCache: false, lastOnlineAt: null, waiting: {},
    ...over,
  });
}

beforeEach(() => {
  localStorage.clear();
  reset();
});

describe('chat pages', () => {
  it('setChat drops an answered request and clears text that was still streaming', () => {
    reset({ chats: { other: { messages: [msg('keep')], pending: [], streaming: {}, loaded: true } } });
    setChat('s1', [msg('m')], [{ id: 'open', resolvedAs: undefined } as Permission, { id: 'shut', resolvedAs: 'allow' } as Permission]);
    expect(usePhone.getState().chats.s1).toMatchObject({ pending: [{ id: 'open' }], streaming: {}, loaded: true });
    expect(usePhone.getState().chats.other?.messages).toHaveLength(1);
  });

  it('prependChat keeps the message already on screen and does not mark an empty chat loaded', () => {
    reset({ chats: { s1: { messages: [msg('new', 'current')], pending: [{ id: 'p' } as Permission], streaming: {}, loaded: true } } });
    prependChat('s1', [msg('old'), msg('new', 'stale copy')]);
    expect(usePhone.getState().chats.s1?.messages.map((m) => m.id)).toEqual(['old', 'new']);
    expect(usePhone.getState().chats.s1?.messages[1]?.parts).toEqual([{ type: 'text', text: 'current' }]);
    expect(usePhone.getState().chats.s1?.loaded).toBe(true);
    expect(usePhone.getState().chats.s1?.pending).toHaveLength(1);
    prependChat('missing', [msg('a')]);
    expect(usePhone.getState().chats.missing).toMatchObject({ loaded: false, pending: [], messages: [msg('a')] });
  });
});

describe('session events', () => {
  const base = (): PhoneState => ({ ...usePhone.getState(), sessions: { s1: session('s1', { status: 'working' }) }, chats: { s1: { messages: [msg('m1'), msg('m2')], pending: [], streaming: { m1: 'Hi', other: 'stay' }, loaded: true } } });

  it('ignores a thinking delta, drops a removed message, and clears streaming only when the turn ends', () => {
    let s = base();
    expect(applySessionEvent(s, 's1', { type: 'delta', messageId: 'm1', kind: 'thinking', text: 'secret' })).toEqual({});
    expect(s.chats.s1?.streaming.m1).toBe('Hi');
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'message_removed', messageId: 'm2' }) };
    expect(s.chats.s1?.messages.map((m) => m.id)).toEqual(['m1']);
    expect(s.chats.s1?.streaming.other).toBe('stay');
    const working = applySessionEvent(s, 's1', { type: 'status', status: 'working' });
    expect(working.chats).toBeUndefined();
    expect(working.sessions?.s1?.status).toBe('working');
    const idle = applySessionEvent(s, 's1', { type: 'status', status: 'idle' });
    expect(idle.chats?.s1?.streaming).toEqual({});
    expect(applySessionEvent(s, 'missing', { type: 'status', status: 'idle' })).toEqual({});
    const next = session('s1', { title: 'Renamed', status: 'idle' });
    expect(applySessionEvent(s, 's1', { type: 'session', session: next }).sessions?.s1?.title).toBe('Renamed');
    expect(applySessionEvent(s, 's1', { type: 'nope' } as unknown as SessionEvent)).toEqual({});
  });
});

describe('projects, chats and catch-up memory', () => {
  it('updates a project in place and removes only the named one', () => {
    reset({ projects: [{ id: 'a', name: 'A' } as Project, { id: 'b', name: 'B' } as Project], sessions: { s1: session('s1') } });
    onProject({ id: 'b', name: 'B2' } as Project);
    expect(usePhone.getState().projects.map((p) => p.name)).toEqual(['A', 'B2']);
    onProject({ id: 'c', name: 'C' } as Project);
    expect(usePhone.getState().projects.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    onProjectRemoved('a');
    expect(usePhone.getState().projects.map((p) => p.id)).toEqual(['c', 'b']);
    expect(usePhone.getState().sessions.s1).toBeTruthy();
  });

  it('lists a project\'s chats without shells or archived ones, newest first', () => {
    const sessions = {
      old: session('old', { lastEventAt: 1 }),
      neu: session('neu', { lastEventAt: 9 }),
      gone: session('gone', { archived: true, lastEventAt: 8 }),
      sh: session('sh', { kind: 'shell', lastEventAt: 7 }),
      other: session('other', { projectId: 'p2', lastEventAt: 6 }),
    };
    expect(chatsOf({ sessions }, 'p1').map((s) => s.id)).toEqual(['neu', 'old']);
  });

  it('reads a catch-up time only when it is a positive finite number', () => {
    expect(catchUpSince()).toBeUndefined();
    for (const bad of ['0', '-3', 'nope', 'Infinity']) {
      localStorage.setItem(CATCH_UP_KEY, bad);
      expect(catchUpSince()).toBeUndefined();
    }
    localStorage.setItem(CATCH_UP_KEY, '1200');
    expect(catchUpSince()).toBe(1200);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(catchUpSince()).toBeUndefined();
    vi.restoreAllMocks();
  });

  it('keeps only the newest chats, and will not restore a cut one or a broken blob', () => {
    const n = PHONE_WEB.cache.maxSessions;
    const sessions = Array.from({ length: n + 1 }, (_, i) => session(`s${i}`, { lastEventAt: i }));
    const attention = [{ sessionId: 's0', projectId: 'p1', kind: 'done' as const, since: 1 }, { sessionId: `s${n}`, projectId: 'p1', kind: 'done' as const, since: 2 }];
    reset({
      projects: [{ id: 'p1', name: 'P' } as Project],
      sessions: Object.fromEntries(sessions.map((s) => [s.id, s])),
      attention,
      waiting: { s0: { id: 'cut' } as Permission, [`s${n}`]: { id: 'kept' } as Permission },
    });
    keepLists({ projects: usePhone.getState().projects, sessions, attention, profiles: [] }, 1_000);
    reset({ loadedAt: null });
    expect(restoreLists(1_000)).toBe(true);
    expect(usePhone.getState().sessions.s0).toBeUndefined();
    expect(usePhone.getState().sessions[`s${n}`]).toBeTruthy();
    expect(usePhone.getState().attention.map((a) => a.sessionId)).toEqual([`s${n}`]);
    expect(usePhone.getState().waiting.s0).toBeUndefined();
    expect(usePhone.getState().waiting[`s${n}`]?.id).toBe('kept');
    expect(usePhone.getState().fromCache).toBe(true);

    reset({ loadedAt: null });
    localStorage.setItem(PHONE_WEB.cache.key, 'null');
    expect(restoreLists()).toBe(false);
    localStorage.setItem(PHONE_WEB.cache.key, '[]');
    expect(restoreLists()).toBe(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(restoreLists()).toBe(false);
    vi.restoreAllMocks();
  });

  it('a snooze does not hide a chat that failed or still needs you when attention is empty', () => {
    const chats = [session('need', { status: 'needs_you' }), session('bad', { status: 'error' }), session('quiet')];
    const snoozes = chats.map((c) => ({ sessionId: c.id, wakeAt: 5 }) as Snooze);
    const split = splitSnoozed(chats, { snoozes, attention: [] });
    expect(split.listed.map((c) => c.id)).toEqual(['need', 'bad']);
    expect(split.snoozed.map((row) => row.chat.id)).toEqual(['quiet']);
    const rows = catchUpRows({
      catchUp: [
        { sessionId: 'missing' },
        { sessionId: 'gone' },
        { sessionId: 'run' },
        { sessionId: 'ok' },
      ] as never,
      attention: [],
      sessions: {
        gone: session('gone', { archived: true }),
        run: session('run', { status: 'working' }),
        ok: session('ok'),
      },
      projects: [],
    });
    expect(rows.map((row) => row.session.id)).toEqual(['ok']);
  });
});
