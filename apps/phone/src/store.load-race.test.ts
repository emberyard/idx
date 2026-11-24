import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attention, Message, Permission, Project, Session } from '@idx/protocol/schemas';
import { loadChat, loadHome } from './app';
import type { Connection } from './connection';
import { applyChatPage, applyHomePage, beginChatLoad, beginHomeLoad, onProject, onProjectRemoved, onSessionEvent, setChat, setHome, usePhone, type Lists } from './store';

const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'personal', kind: 'claude', title: id, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
} as Session);

const msg = (id: string, text: string): Message => ({ id, sessionId: 's', role: 'assistant', ts: 1, parts: [{ type: 'text', text }] });

function perm(id: string, ts: number, resolvedAs?: Permission['resolvedAs']): Permission {
  return { id, sessionId: 's', tool: 'Bash', input: {}, ts, ...(resolvedAs ? { resolvedAs } : {}) };
}

const att = (sessionId: string, since: number): Attention => ({ sessionId, projectId: 'p1', kind: 'permission', since });

const emptyLists = { projects: [], sessions: [], attention: [], profiles: [] } as Lists;

beforeEach(() => {
  usePhone.setState({
    projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {},
    waiting: {}, loadedAt: null, fromCache: false, loadFailed: null, catchUp: [], results: {},
  });
  window.localStorage.clear();
});

/** Lists other than `session.list` resolve immediately. `session.list` waits on the returned releasers, in call order. */
function deferredLists(): { conn: Connection; release: Array<(sessions: Session[]) => void> } {
  const release: Array<(sessions: Session[]) => void> = [];
  const conn = {
    call: vi.fn(async (method: string) => {
      if (method === 'session.list') return new Promise<Session[]>((r) => { release.push(r); });
      if (method === 'project.list' || method === 'attention.list' || method === 'profile.list' || method === 'snooze.list' || method === 'session.results') return [];
      return null;
    }),
  } as unknown as Connection;
  return { conn, release };
}

describe('chat page applied over live events', () => {
  it('keeps a message and a stream that arrived while the page was in flight', () => {
    const seeded = msg('m1', 'seed');
    setChat('s', [seeded], []);
    const gen = beginChatLoad('s');
    const updated = msg('m1', 'edited live');
    const arrived = msg('m2', 'arrived');
    onSessionEvent('s', { type: 'message', message: updated });
    onSessionEvent('s', { type: 'message', message: arrived });
    onSessionEvent('s', { type: 'delta', messageId: 'm1', kind: 'text', text: 'partial' });
    onSessionEvent('s', { type: 'delta', messageId: 'm3', kind: 'text', text: 'stream' });
    applyChatPage('s', [msg('m1', 'server old')], [], gen);
    const chat = usePhone.getState().chats.s;
    expect(chat?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(chat?.messages[0]).toBe(updated);
    expect(chat?.messages[1]).toBe(arrived);
    expect(chat?.streaming).toEqual({ m3: 'stream' });
  });

  it('uses the server pending list unless that array changed during the load', () => {
    setChat('s', [], [perm('seed', 1)]);
    const untouched = beginChatLoad('s');
    applyChatPage('s', [], [perm('server', 2), perm('done', 3, 'allow')], untouched);
    expect(usePhone.getState().chats.s?.pending.map((p) => p.id)).toEqual(['server']);

    setChat('s', [], [perm('seed', 1)]);
    const changed = beginChatLoad('s');
    onSessionEvent('s', { type: 'permission', permission: perm('live', 4) });
    applyChatPage('s', [], [perm('server', 2)], changed);
    expect(usePhone.getState().chats.s?.pending.map((p) => p.id)).toEqual(['seed', 'live']);
  });

  it('does not restore a message removed while the page was in flight', () => {
    setChat('s', [msg('m1', 'seed'), msg('m2', 'gone')], []);
    const gen = beginChatLoad('s');
    onSessionEvent('s', { type: 'message_removed', messageId: 'm2' });
    applyChatPage('s', [msg('m1', 'server'), msg('m2', 'server still has it')], [], gen);
    expect(usePhone.getState().chats.s?.messages.map((m) => m.id)).toEqual(['m1']);
  });

  it('ignores an older chat page that is applied after a newer one', () => {
    setChat('s', [msg('m0', 'seed')], []);
    const older = beginChatLoad('s');
    const newer = beginChatLoad('s');
    applyChatPage('s', [msg('new', 'n')], [], newer);
    applyChatPage('s', [msg('old', 'o')], [], older);
    expect(usePhone.getState().chats.s?.messages.map((m) => m.id)).toEqual(['new']);
  });
});

describe('home lists applied over live events', () => {
  it('keeps a session that arrived or changed during the load, and drops an untouched one the server omits', () => {
    const a = session('a');
    const b = session('b');
    const d = session('d');
    setHome({ projects: [], sessions: [a, b, d], attention: [att('a', 1)], profiles: [] });
    const gen = beginHomeLoad();
    onSessionEvent('a', { type: 'status', status: 'working' });
    const liveA = usePhone.getState().sessions.a;
    const c = session('c');
    onSessionEvent('c', { type: 'session', session: c });
    const liveAttention = [att('c', 2)];
    usePhone.setState({ attention: liveAttention });
    const serverD = session('d', { archived: true });
    applyHomePage({ projects: [], sessions: [session('a', { title: 'from server' }), serverD], attention: [], profiles: [] }, gen);
    const sessions = usePhone.getState().sessions;
    expect(sessions.a).toBe(liveA);
    expect(sessions.a?.status).toBe('working');
    expect(sessions.b).toBeUndefined();
    expect(sessions.c).toBe(c);
    expect(sessions.d).toBe(serverD);
    expect(usePhone.getState().attention).toBe(liveAttention);
  });

  it('keeps a project added during the load and does not restore one removed during the load', () => {
    const project = (id: string, name: string): Project => ({ id, name, path: `/${id}`, kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false });
    const stay = project('keep', 'Keep');
    const drop = project('drop', 'Drop');
    setHome({ projects: [stay, drop], sessions: [], attention: [], profiles: [] });
    const gen = beginHomeLoad();
    onProjectRemoved('drop');
    const added = project('new', 'New');
    onProject(added);
    applyHomePage({ projects: [stay, drop], sessions: [], attention: [], profiles: [] }, gen);
    const ids = usePhone.getState().projects.map((p) => p.id);
    expect(ids).toContain('new');
    expect(ids).toContain('keep');
    expect(ids).not.toContain('drop');
  });

  it('ignores an older home page that is applied after a newer one', () => {
    setHome({ ...emptyLists, sessions: [session('seed')] });
    const older = beginHomeLoad();
    const newer = beginHomeLoad();
    applyHomePage({ ...emptyLists, sessions: [session('new')] }, newer);
    applyHomePage({ ...emptyLists, sessions: [session('old')] }, older);
    expect(Object.keys(usePhone.getState().sessions)).toEqual(['new']);
  });
});

describe('loadChat and loadHome use the merge', () => {
  it('loadChat keeps a message that arrived while session.messages was in flight', async () => {
    setChat('s', [msg('m1', 'seed')], []);
    let release!: (page: { messages: Message[]; pendingPermissions: Permission[] }) => void;
    const conn = {
      call: vi.fn(() => new Promise((r) => { release = r; })),
    } as unknown as Connection;
    const flight = loadChat(conn, 's');
    const live = msg('m2', 'live');
    onSessionEvent('s', { type: 'message', message: live });
    release({ messages: [msg('m1', 'server')], pendingPermissions: [] });
    await flight;
    expect(usePhone.getState().chats.s?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(usePhone.getState().chats.s?.messages[1]).toBe(live);
  });

  it('an older loadChat does not overwrite a newer one', async () => {
    const pending: Array<(page: { messages: Message[]; pendingPermissions: Permission[] }) => void> = [];
    const conn = { call: vi.fn(() => new Promise((r) => { pending.push(r); })) } as unknown as Connection;
    const first = loadChat(conn, 's');
    const second = loadChat(conn, 's');
    pending[1]!({ messages: [msg('new', 'n')], pendingPermissions: [] });
    await second;
    pending[0]!({ messages: [msg('old', 'o')], pendingPermissions: [] });
    await first;
    expect(usePhone.getState().chats.s?.messages.map((m) => m.id)).toEqual(['new']);
  });

  it('loadHome keeps a session that arrived while the lists were in flight, and a stale list does not win', async () => {
    const { conn, release } = deferredLists();
    const first = loadHome(conn);
    const second = loadHome(conn);
    expect(release).toHaveLength(2);
    // Both reads have already snapshotted. The row shows up while they are in flight.
    const arrived = session('arrived');
    onSessionEvent('arrived', { type: 'session', session: arrived });
    release[1]!([session('new')]);
    await second;
    expect(usePhone.getState().sessions.arrived).toBe(arrived);
    expect(usePhone.getState().sessions.new?.id).toBe('new');
    release[0]!([session('old')]);
    await first;
    expect(usePhone.getState().sessions.arrived).toBe(arrived);
    expect(usePhone.getState().sessions.new?.id).toBe('new');
    expect(usePhone.getState().sessions.old).toBeUndefined();
  });
});
