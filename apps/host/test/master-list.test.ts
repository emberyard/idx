import { CLI_BRIDGE } from '@idx/protocol/config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { methods, type MethodName, type Project, type Session } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { CliBridge, type HostRpc } from '../src/cli-bridge/cli-bridge-service.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { WorkService, type WorkNeed, type WorkSession } from '../src/work/work-service.js';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';

/**
 * IDX-1587: the owner's case, end to end through the real tool: a project with 110 chats, none of them on the work list, one running three helpers and
 * background jobs. The master asks `idx_work_list` and must see real work at once, in the app's own words, scoped to its project.
 */
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const DAY = 24 * 60 * 60 * 1000;
type R = Awaited<ReturnType<CliBridge['call']>>;

let env: TestEnv;
afterEach(() => env.cleanup());

function world() {
  env = makeTestEnv();
  const db = env.deps.db;
  seedProject(db, P1); seedProject(db, P2);
  env.tick(200 * DAY); // the test clock starts near zero: give the chats a past to have been active in
  const now = env.deps.now();
  const sessions = new Map<string, Session>();
  const needs = new Map<string, WorkNeed>();
  const finished = new Set<string>();
  const busy = new Map<string, { helpers: number; jobs: number }>();
  const attention: Array<{ sessionId: string; projectId: string; kind: 'permission' | 'question' | 'done' | 'error'; since: number }> = [];
  const chat = (id: string, o: Partial<Session> = {}): Session => {
    const s: Session = { id, projectId: P1, profileId: 'personal', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: now, lastEventAt: now - 40 * DAY, pinned: false, archived: false, ...o };
    sessions.set(id, s);
    return s;
  };
  const projects: Project[] = [
    { id: P1, name: 'w2-rc', path: '/work/a', kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false },
    { id: P2, name: 'Universal tool', path: '/work/b', kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false },
  ];
  const svc = new WorkService({
    db, now: env.deps.now, log: () => undefined, allowed: () => true, session: (id) => sessions.get(id) as WorkSession | undefined, needs: () => needs, finished: () => finished,
    chats: (pid) => [...sessions.values()].filter((x) => pid === undefined || x.projectId === pid) as WorkSession[], busy: (id) => busy.get(id) ?? { helpers: 0, jobs: 0 },
    did: () => null, searchChats: () => [], changed: () => undefined,
  });
  const settings = new SettingsService(env.deps);
  const rpc = (async (method: MethodName, params: unknown) => {
    const p = methods[method].params.parse(params ?? {}) as Record<string, unknown>;
    const out = ((): unknown => {
      switch (method) {
        case 'work.list': return svc.list(p as never);
        case 'work.counts': return svc.counts(p as never);
        case 'session.list': return [...sessions.values()].filter((x) => !p.projectId || x.projectId === p.projectId);
        case 'project.list': return projects;
        case 'attention.list': return attention;
        default: throw new Error(`no ${method}`);
      }
    })();
    return methods[method].result.parse(out);
  }) as HostRpc;
  const bridge = new CliBridge({
    db, now: env.deps.now, log: (m, e) => { if (process.env.BRIDGE_DEBUG) console.error(m, e); }, allowed: () => true, labs: () => ({ features: [] }), settings,
    projects: { list: () => projects.map((p) => ({ id: p.id, name: p.name })) },
    sessions: { list: () => [...sessions.values()].map((s) => ({ id: s.id, projectId: s.projectId, title: s.title, status: s.status, kind: s.kind })) },
    attention: { list: () => attention }, version: '9.9.9', command: () => 'x', rpc, masterOf: (id) => (sessions.get(id)?.role === 'master' ? (sessions.get(id)!.masterScope === 'all' ? 'all' : 'project') : null),
  });
  return { bridge, chat, needs, finished, busy, attention, now, settings };
}
const ok = async (p: Promise<R>): Promise<Record<string, any>> => { const r = await p; expect(r.ok, JSON.stringify(r)).toBe(true); return (r as { data: Record<string, any> }).data; };

describe('IDX-1587: the master\'s list is not opt-in, and speaks the app\'s words', () => {
  it('the owner\'s case: 110 chats, none on the work list, one running helpers and jobs, then the master calls idx_work_list', async () => {
    const w = world();
    for (let i = 0; i < 105; i++) w.chat(`old${i}`);                                         // 105 chats nothing is going on in
    w.chat('m1', { role: 'master', title: 'Make the sidebar calmer', status: 'working', lastEventAt: w.now }); // the asking master, itself working
    w.chat('outreach', { projectId: P2, status: 'working', lastEventAt: w.now });             // another project's work: not this master's
    w.chat('busy', { title: 'Active Work - IDX development backlog', status: 'idle', lastEventAt: w.now - 20 * 60_000 });
    w.busy.set('busy', { helpers: 3, jobs: 2 });
    w.chat('reply', { status: 'done', lastEventAt: w.now - 3 * DAY });
    w.finished.add('reply');
    w.attention.push({ sessionId: 'reply', projectId: P1, kind: 'done', since: w.now - 3 * DAY });
    w.chat('asks', { status: 'needs_you', lastEventAt: w.now - 60_000 });
    w.needs.set('asks', 'answer');
    w.attention.push({ sessionId: 'asks', projectId: P1, kind: 'question', since: w.now - 60_000 });

    const d = await ok(w.bridge.call('idx_work_list', {}, 'm1'));
    const items = d.items as Array<Record<string, any>>;
    expect(items.map((r) => r.title).sort()).toEqual(['Active Work - IDX development backlog', 'Chat asks', 'Chat reply']);
    // B scope: this project only, no other project's chat; D itself: the asking master is not in its own list
    expect(items.some((r) => r.title === 'Chat outreach' || r.id === 'chat:m1' || r.owner?.chatId === 'm1')).toBe(false);
    expect(d.projectId).toBe(P1);
    // A: not opt-in. Every row is a chat on no work item; the chat with helpers and jobs running is Working, never idle
    expect(items.every((r) => r.onList === false && r.itemId === null)).toBe(true);
    const busy = items.find((r) => r.owner.chatId === 'busy')!;
    expect(busy).toMatchObject({ state: 'working', stateWord: 'Working', running: { helpers: 3, jobs: 2 } });
    // E words: from the app's own vocabulary; a finished unread reply is New reply, never Needs you
    expect(items.find((r) => r.owner.chatId === 'reply')).toMatchObject({ stateWord: 'New reply', newReply: true, state: 'open' });
    expect(items.find((r) => r.owner.chatId === 'asks')).toMatchObject({ stateWord: 'Needs you', state: 'needs_you' });
    expect(d.counts).toEqual({ open: 3, needsYou: 1, done: 0 });
  });

  it('IDX-1587: a list that is cut says the total and gives nextCursor; the next page continues, and the note does not claim everything is listed', async () => {
    const w = world();
    w.chat('m1', { role: 'master', title: 'Lead', status: 'idle' });
    for (let i = 0; i < 7; i++) w.chat(`c${i}`, { status: 'working', lastEventAt: w.now - i * 1000 });
    const first = await ok(w.bridge.call('idx_work_list', { limit: 3 }, 'm1'));
    expect(first).toMatchObject({ total: 7, truncated: true, nextCursor: '3' });
    expect((first.items as unknown[]).length).toBe(3);
    expect(String(first.note)).toContain('Not every row is here');
    const second = await ok(w.bridge.call('idx_work_list', { limit: 3, cursor: first.nextCursor }, 'm1'));
    expect(second).toMatchObject({ total: 7, truncated: true, nextCursor: '6' });
    const last = await ok(w.bridge.call('idx_work_list', { limit: 3, cursor: second.nextCursor }, 'm1'));
    expect(last).toMatchObject({ truncated: false, nextCursor: null });
    const ids = [first, second, last].flatMap((d) => (d.items as Array<{ owner: { chatId: string } }>).map((x) => x.owner.chatId));
    expect(new Set(ids).size).toBe(7);
    expect(String(last.note)).not.toContain('Not every row is here');
  });

  it('privacy: with "Chat titles and text" off a row for a chat on no work item carries no title, no what-it-did line and no chat title anywhere; the state and counts still show', async () => {
    const w = world();
    w.chat('m1', { role: 'master', status: 'idle' });
    w.chat('secret', { title: 'Quarterly layoffs plan', status: 'working', lastEventAt: w.now });
    w.settings.set({ mcpReadChats: false });
    const d = await ok(w.bridge.call('idx_work_list', {}, 'm1'));
    const row = (d.items as Array<Record<string, any>>)[0]!;
    expect(row).toMatchObject({ onList: false, state: 'working', title: null });
    expect(JSON.stringify(d)).not.toContain('Quarterly layoffs');
    expect(row.did).toBeUndefined();
    expect(d.counts.open).toBe(1);
    // find needs the same switch: refused outright, nothing quoted
    const f = await w.bridge.call('idx_work_find', { query: 'layoffs' }, 'm1');
    expect(f.ok).toBe(false);
    // and back on, the title is there
    w.settings.set({ mcpReadChats: true });
    expect(((await ok(w.bridge.call('idx_work_list', {}, 'm1'))).items as Array<Record<string, any>>)[0]!.title).toBe('Quarterly layoffs plan');
  });

  it('the app-level master still sees ALL projects (not held to a project), never its own chat, and a project master only its own', async () => {
    const w = world();
    w.chat('app', { role: 'master', masterScope: 'all', status: 'working', lastEventAt: w.now });
    w.chat('pm', { role: 'master', status: 'working', lastEventAt: w.now });
    w.chat('a', { status: 'working', lastEventAt: w.now });
    w.chat('b', { projectId: P2, status: 'working', lastEventAt: w.now });
    const all = await ok(w.bridge.call('idx_work_list', {}, 'app'));
    expect((all.items as Array<Record<string, any>>).map((r) => r.owner.chatId).sort()).toEqual(['a', 'b']);
    expect(all.projectId).toBeUndefined();
    expect(all.counts.open).toBe(2);
    const mine = await ok(w.bridge.call('idx_work_list', {}, 'pm'));
    expect((mine.items as Array<Record<string, any>>).map((r) => r.owner.chatId)).toEqual(['a']);
    const chats = await ok(w.bridge.call('idx_chats_list', {}, 'app'));
    expect((chats.chats as Array<Record<string, any>>).map((c) => c.id).sort()).toEqual(['a', 'app', 'b', 'pm']);
  });

  it('naming: a master chat is never listed under its first prompt: the chat listing hands the fixed name', async () => {
    const w = world();
    w.chat('m1', { role: 'master', title: 'Make the sidebar calmer and add counters', status: 'idle' });
    const d = await ok(w.bridge.call('idx_chats_list', {}, 'm1'));
    const row = (d.chats as Array<Record<string, any>>).find((c) => c.id === 'm1')!;
    expect(row.title).toBe(MASTER_CHAT.master.copy.chatTitle('w2-rc'));
  });

  it('B: a master\'s chat listing defaults to its project; any other chat does too and can widen it', async () => {
    const w = world();
    w.chat('m1', { role: 'master' }); w.chat('a'); w.chat('b', { projectId: P2 });
    const mine = await ok(w.bridge.call('idx_chats_list', {}, 'm1'));
    expect((mine.chats as Array<Record<string, any>>).map((c) => c.id).sort()).toEqual(['a', 'm1']);
    // IDX-1836: any other chat defaults to its own project too; allProjects (or naming a project) widens it.
    const other = await ok(w.bridge.call('idx_chats_list', {}, 'a'));
    expect((other.chats as Array<Record<string, any>>).map((c) => c.id).sort()).toEqual(['a', 'm1']);
    const wide = await ok(w.bridge.call('idx_chats_list', { allProjects: true }, 'a'));
    expect((wide.chats as Array<Record<string, any>>).map((c) => c.id).sort()).toEqual(['a', 'b', 'm1']);
  });

  it('E: idx_status counts only what waits on the person as needing them; a finished reply is counted apart as a new reply', async () => {
    const w = world();
    w.chat('a'); w.chat('b'); w.chat('c');
    w.attention.push({ sessionId: 'a', projectId: P1, kind: 'permission', since: 1 }, { sessionId: 'b', projectId: P1, kind: 'done', since: 2 }, { sessionId: 'c', projectId: P1, kind: 'done', since: 3 });
    const d = await ok(w.bridge.call('idx_status', {}));
    expect(d.needYou).toBe(1);
    expect(d.newReplies).toBe(2);
    expect((d.needYouList as Array<{ kind: string }>).map((x) => x.kind)).toEqual(['permission']);
  });

  it('C: the standing instructions forbid guessing; B: they scope to this project; the words are the app\'s', () => {
    const t = MASTER_CHAT.master.instructions;
    expect(t).toMatch(/Answer only from what the tools return now/);
    expect(t).toMatch(/not on record/);
    expect(t).toMatch(/Never write "probably"/);
    expect(t).toMatch(/Never invent ticket, pull request or chat names/);
    expect(t).toMatch(/report only this project unless the person asks about another/);
    expect(t).toMatch(/never list other projects/);
    expect(t).toMatch(/New reply/);
    expect(MASTER_CHAT.master.copy.newReply).toBe('New reply');
    expect(MASTER_CHAT.copy.state.needs_you).toBe('Needs you');
    expect(CLI_BRIDGE.serverName).toBe('idx');
  });
});
