import { RpcErrorCode } from '@idx/protocol/rpc';
import { MASTER_FRESH as F } from '@idx/protocol/config-master-memory';
import type { Message, Session, WorkRow } from '@idx/protocol/schemas';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { migrations } from '../src/db/database.js';
import { AsksService } from '../src/work/asks-service.js';
import { MasterFresh } from '../src/work/master-fresh.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

/** IDX-1591 / IDX-1608: the asks list, the decisions note and the fresh start of a coordinator chat. A real database; the host's other sources are small stand-ins. */

const P1 = 'proj-1';
const msg = (id: string, role: 'user' | 'assistant', text: string, ts: number): Message => ({ id, sessionId: 'tl', role, ts, parts: [{ type: 'text', text }] });

describe('migration (IDX-1591 / IDX-1608)', () => {
  it('adds three tables to the previous schema, no foreign keys, and nothing else', () => {
    const db = new Database(':memory:');
    const IDX = migrations.findIndex((m) => m.includes('CREATE TABLE IF NOT EXISTS asks'));
    expect(IDX).toBeGreaterThan(0);
    for (let v = 0; v < IDX; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[IDX]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['asks', 'decision_notes', 'master_fresh']);
    for (const t of ['asks', 'decision_notes', 'master_fresh']) expect(db.prepare(`PRAGMA foreign_key_list(${t})`).all()).toEqual([]);
    expect(() => db.prepare("INSERT INTO asks (id, session_id, text, state, created_at, updated_at, last_asked_at) VALUES ('a', 's', 't', 'nonsense', 1, 1, 1)").run()).toThrow();
    expect(() => db.prepare("INSERT INTO decision_notes (id, scope, text, who, created_at) VALUES ('d', '*', 't', 'robot', 1)").run()).toThrow();
    db.close();
  });
});

describe('AsksService', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());
  const chats: Record<string, Message[]> = {};
  const items = new Map<string, { title: string; ownerChatId: string | null; state: 'needs_you' | 'stuck' | 'working' | 'open' | 'done'; closed: boolean; newReply: boolean; projectId: string | null }>();
  const gone = new Set<string>();
  let allowed = true;
  const changes: number[] = [];

  const make = (): AsksService => {
    env = makeTestEnv();
    for (const k of Object.keys(chats)) delete chats[k];
    items.clear(); gone.clear(); allowed = true; changes.length = 0;
    chats.tl = [msg('u1', 'user', 'Please ship the pricing page', 10), msg('a1', 'assistant', 'On it.', 11)];
    chats.ceo = [msg('c1', 'user', 'What is open?', 10)];
    return new AsksService({
      db: env.deps.db, now: env.deps.now, allowed: () => allowed,
      scopeOf: (id) => (id === 'tl' ? P1 : id === 'ceo' ? '*' : null),
      ordinaryScopeOf: (id) => (id === 'w1' ? P1 : null),
      projectName: (id) => (id === P1 ? 'Alpha' : id),
      messages: (id) => chats[id] ?? [],
      item: (id) => items.get(id),
      chatExists: (id) => !gone.has(id) && ['tl', 'ceo', 'w1', 'w2'].includes(id),
      changed: () => { changes.push(1); },
    });
  };

  it('notes an ask in the person\'s own words, linked to their message', () => {
    const a = make();
    const { row, repeated } = a.note({ sessionId: 'tl' });
    expect(repeated).toBe(false);
    expect(row).toMatchObject({ text: 'Please ship the pricing page', state: 'open', messageId: 'u1', projectId: P1, repeatCount: 1, jump: { kind: 'asked', chatId: 'tl', messageId: 'u1' } });
    expect(a.note({ sessionId: 'tl', text: 'Rename the repo' }).row.text).toBe('Rename the repo');
    expect(changes.length).toBe(2);
  });

  it('a repeat moves the count and the last-asked time and adds no row; Undo restores the old figures', () => {
    const a = make();
    const first = a.note({ sessionId: 'tl' }).row;
    env.tick(60_000);
    const again = a.note({ sessionId: 'tl', sameAs: first.id });
    expect(again.repeated).toBe(true);
    expect(again.row).toMatchObject({ id: first.id, repeatCount: 2, createdAt: first.createdAt });
    expect(again.row.lastAskedAt).toBe(first.lastAskedAt + 60_000);
    expect(a.list({ sessionId: 'tl' }).rows).toHaveLength(1);
    a.restore({ before: { ...again.row, repeatCount: again.before!.repeatCount, lastAskedAt: again.before!.lastAskedAt } });
    expect(a.list({ sessionId: 'tl' }).rows[0]).toMatchObject({ repeatCount: 1, lastAskedAt: first.lastAskedAt });
    expect(() => a.note({ sessionId: 'tl', sameAs: 'nope' })).toThrow(/not on the list/);
  });

  it('hand over, answer, drop and reopen; the answer defaults to the latest answer in the chat', () => {
    const a = make();
    items.set('i1', { title: 'Pricing page', ownerChatId: 'w1', state: 'working', closed: false, newReply: false, projectId: P1 });
    const ask = a.note({ sessionId: 'tl' }).row;
    expect(() => a.update({ id: ask.id, state: 'handed' })).toThrow(/work item or chat/);
    const handed = a.update({ id: ask.id, state: 'handed', itemId: 'i1' }).row;
    expect(handed).toMatchObject({ state: 'handed', handed: { itemId: 'i1', itemTitle: 'Pricing page', chatId: 'w1' }, linked: 'working', jump: { kind: 'handed', chatId: 'w1' } });
    const answered = a.update({ id: ask.id, state: 'answered' }).row;
    expect(answered).toMatchObject({ state: 'answered', answered: { chatId: 'tl', messageId: 'a1' }, jump: { kind: 'answered', chatId: 'tl', messageId: 'a1' } });
    expect(a.update({ id: ask.id, state: 'open' }).row).toMatchObject({ state: 'open', handed: null, answered: null });
    expect(a.update({ id: ask.id, state: 'dropped' }).row.state).toBe('dropped');
    expect(() => a.update({ id: ask.id, itemId: 'ghost' })).toThrow(/not in the list/);
  });

  it('shows the state of the linked item (Ready for review, Done) and never marks the ask answered by itself', () => {
    const a = make();
    items.set('i1', { title: 'Pricing page', ownerChatId: 'w1', state: 'open', closed: false, newReply: true, projectId: P1 });
    const ask = a.note({ sessionId: 'tl' }).row;
    a.update({ id: ask.id, state: 'handed', itemId: 'i1' });
    expect(a.list({ sessionId: 'tl' }).rows[0]).toMatchObject({ state: 'handed', linked: 'review' });
    items.set('i1', { ...items.get('i1')!, closed: true, state: 'done', newReply: false });
    expect(a.list({ sessionId: 'tl' }).rows[0]).toMatchObject({ state: 'handed', linked: 'done' });
    items.set('i1', { ...items.get('i1')!, closed: false, state: 'needs_you', newReply: true });
    expect(a.list({ sessionId: 'tl' }).rows[0]!.linked).toBe('needs_you'); // a waiting question outranks "Ready for review"
  });

  it('lists open and handed first (oldest first), then answered; answered ones are counted and capped', () => {
    const a = make();
    const one = a.note({ sessionId: 'tl', text: 'one' }).row; env.tick(10);
    const two = a.note({ sessionId: 'tl', text: 'two' }).row; env.tick(10);
    const three = a.note({ sessionId: 'tl', text: 'three' }).row;
    a.update({ id: two.id, state: 'answered' });
    const l = a.list({ sessionId: 'tl' });
    expect(l.rows.map((r) => r.text)).toEqual(['one', 'three', 'two']);
    expect(l.answeredCount).toBe(1);
    a.update({ id: one.id, state: 'dropped' });
    expect(a.list({ sessionId: 'tl' }).rows.map((r) => r.text)).toEqual(['three', 'two']);
    expect(a.list({ sessionId: 'tl' }).droppedCount).toBe(1);
    expect(three.state).toBe('open');
  });

  it('is scoped: a chat that is not a coordinator keeps nothing; one coordinator never reads another\'s asks', () => {
    const a = make();
    expect(() => a.note({ sessionId: 'plain' })).toThrowError(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    expect(() => a.list({ sessionId: 'plain' })).toThrow();
    a.note({ sessionId: 'tl' });
    expect(a.list({ sessionId: 'ceo' }).rows).toEqual([]);
    expect(a.openFor('ceo')).toEqual([]);
    // The CEO says which project an ask is about; a Team Lead's asks always carry its own project.
    expect(a.note({ sessionId: 'ceo', projectId: 'p9' }).row.projectId).toBe('p9');
    expect(a.note({ sessionId: 'tl', text: 'x', projectId: 'p9' }).row.projectId).toBe(P1);
  });

  it('IDX-1646 Off: the tools still read and write the asks and decisions, nothing is deleted', () => {
    const a = make();
    a.note({ sessionId: 'tl' });
    allowed = false;
    expect(a.list({ sessionId: 'tl' }).rows).toHaveLength(1); // the owner's open items stay readable
    expect(a.note({ sessionId: 'tl', text: 'y' }).row.text).toBeTruthy();
    expect(a.decisionNote({ sessionId: 'tl', text: 'Ship on Mondays', who: 'person_said' }).text).toBe('Ship on Mondays');
    expect(a.decisionsList({ sessionId: 'tl' }).project).toHaveLength(1);
    allowed = true;
    expect(a.list({ sessionId: 'tl' }).rows.length).toBeGreaterThan(0);
  });

  it('IDX-1646: an ordinary chat keeps asks under its own project, with the switch Off; a chat with no scope is refused', () => {
    const a = make();
    allowed = false;
    chats.w1 = [msg('w1u', 'user', 'Check the logs', 12)];
    expect(a.note({ sessionId: 'w1' }).row).toMatchObject({ text: 'Check the logs', projectId: P1 });
    expect(a.list({ sessionId: 'w1' }).rows).toHaveLength(1);
    expect(() => a.list({ sessionId: 'w2' })).toThrow(/keeps a list of asks/);
  });

  it('Undo of a new ask removes it', () => {
    const a = make();
    const row = a.note({ sessionId: 'tl' }).row;
    a.restore({ before: row, remove: true });
    expect(a.list({ sessionId: 'tl' }).rows).toEqual([]);
  });

  it('decisions: per project and for all projects, who said it, capped, removable; the CEO writes for all', () => {
    const a = make();
    const d1 = a.decisionNote({ sessionId: 'tl', text: 'Never deploy on Fridays', who: 'person_said' });
    a.decisionNote({ sessionId: 'tl', text: 'Seems to like tables', who: 'inferred' });
    const all = a.decisionNote({ sessionId: 'tl', text: 'Reply in English', who: 'person_said', scope: 'all' });
    const ceo = a.decisionNote({ sessionId: 'ceo', text: 'Weekly review on Monday', who: 'person_said', scope: 'project' });
    expect(d1).toMatchObject({ scope: P1, who: 'person_said', messageId: 'u1', sessionId: 'tl' });
    expect([all.scope, ceo.scope]).toEqual(['*', '*']);
    const l = a.decisionsList({ sessionId: 'tl' });
    expect(l.projectName).toBe('Alpha');
    expect(l.project.map((x) => x.text)).toEqual(['Seems to like tables', 'Never deploy on Fridays'].map((t) => t));
    expect(l.all.map((x) => x.text).sort()).toEqual(['Reply in English', 'Weekly review on Monday']);
    expect(a.decisionsList({ sessionId: 'ceo' }).project).toEqual([]);
    expect(a.decisionRemove(d1.id).removed?.text).toBe('Never deploy on Fridays');
    expect(a.decisionRemove(d1.id).removed).toBeNull();
    expect(a.decisionsOf(P1).map((x) => x.text)).toEqual(['Seems to like tables']);
  });
});

describe('MasterFresh', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());

  interface Rig { fresh: MasterFresh; rows: Message[]; started: string[]; session: Session; opts: { share: number | null; requestOpen: boolean; workerWaiting: boolean; allowed: boolean; scope: string | null; done: Array<() => void> }; msgs: Message[]; asks: AsksService }
  const make = (): Rig => {
    env = makeTestEnv();
    const session = { id: 'tl', projectId: P1, kind: 'claude', status: 'idle', archived: false, title: 'Team Lead', providerSessionId: 'old', createdAt: 1, updatedAt: 1, lastEventAt: env.deps.now(), lastActivityAt: env.deps.now(), profileId: 'p', pinned: false } as unknown as Session;
    const msgs: Message[] = [msg('u1', 'user', 'Ship the pricing page', 10), msg('a1', 'assistant', 'Started a Worker.', 11)];
    const rows: Message[] = [];
    const started: string[] = [];
    const ctxTs = env.deps.now();
    const opts: Rig['opts'] = { share: 0.5, requestOpen: false, workerWaiting: false, allowed: true, scope: P1, done: [] };
    const work = (state: WorkRow['state'], title: string): WorkRow => ({ id: title, title, projectId: P1, state, closed: false, newReply: false, owner: { sessionId: 'w1', missing: false, title: 'Pricing chat', kind: 'claude', model: null } } as unknown as WorkRow);
    const asks = new AsksService({
      db: env.deps.db, now: env.deps.now, allowed: () => true, scopeOf: (id) => (id === 'tl' ? P1 : null), messages: () => msgs,
      item: () => undefined, chatExists: () => true, changed: () => undefined,
    });
    const fresh = new MasterFresh({
      db: env.deps.db, now: env.deps.now, log: () => undefined, allowed: () => opts.allowed,
      scopeOf: (id) => (id === 'tl' ? opts.scope : null),
      session: (id) => (id === 'tl' ? session : undefined),
      messages: () => [...msgs, ...(opts.share === null ? [] : [{ id: 'context:1', sessionId: 'tl', role: 'system', ts: ctxTs, parts: [{ type: 'context', usedTokens: opts.share * 1000, maxTokens: 1000, percentage: opts.share * 100 }] } as Message])],
      requestOpen: () => opts.requestOpen, workerWaiting: () => opts.workerWaiting,
      startFresh: async (id) => { started.push(id); },
      addRow: (_id, m) => { const i = rows.findIndex((r) => r.id === m.id); if (i >= 0) rows[i] = m; else rows.push(m); },
      workList: () => [work('working', 'Pricing page'), work('needs_you', 'Login fix')],
      asks, schedule: (fn) => { opts.done.push(fn); }, changed: () => undefined,
    });
    return { fresh, rows, started, session, opts, msgs, asks };
  };

  it('a long chat starts fresh at the end of a turn: same chat id, a divider row that holds the brief', async () => {
    const r = make();
    r.fresh.turnEnded('tl');
    expect(r.opts.done).toHaveLength(1); // the end-of-turn check waits for the context figure; it is scheduled, not run inline
    r.opts.done[0]!();
    await new Promise((x) => setTimeout(x, 0));
    expect(r.started).toEqual(['tl']);
    expect(r.rows).toHaveLength(1);
    const part = r.rows[0]!.parts[0]!;
    expect(r.rows[0]).toMatchObject({ sessionId: 'tl', role: 'system' });
    expect(part).toMatchObject({ type: 'notice', title: F.copy.dividerTitle, fresh: { reason: 'share', delivered: false } });
    const detail = (part as { detail: string }).detail;
    expect(detail).toContain('Pricing page');
    expect(detail).toContain('Waiting on the Owner:\n- Needs you · Login fix');
    expect(detail).toContain('Owner: Ship the pricing page\nYou: Started a Worker.');
    expect(r.fresh.takeBrief('tl')).toBeDefined();
  });

  it('the brief is handed once with the next message, and the divider shows exactly that text', async () => {
    const r = make();
    expect(await r.fresh.maybeStart('tl')).toBe(true);
    const brief = r.fresh.takeBrief('tl')!;
    const shown = (r.rows[0]!.parts[0] as { detail: string }).detail;
    expect(brief.text).toBe(shown);
    brief.commit('m9');
    expect(r.rows[0]!.parts[0]).toMatchObject({ fresh: { delivered: true } });
    expect((r.rows[0]!.parts[0] as { detail: string }).detail).toBe(brief.text);
    expect(r.fresh.takeBrief('tl')).toBeUndefined(); // handed once
  });

  it('a fresh start waits for its first message: no second one is stacked on it', async () => {
    const r = make();
    expect(await r.fresh.maybeStart('tl')).toBe(true);
    expect(await r.fresh.maybeStart('tl')).toBe(false);
    expect(r.started).toEqual(['tl']);
  });

  it('after the first message the old context reading no longer counts (the meter starts over)', async () => {
    const r = make();
    expect(r.fresh.share('tl')).toBeCloseTo(0.5);
    await r.fresh.maybeStart('tl');
    r.fresh.takeBrief('tl')!.commit('m9');
    env.tick(10);
    expect(r.fresh.share('tl')).toBeNull();
    expect(await r.fresh.maybeStart('tl')).toBe(false);
  });

  it('never in the middle of a turn, never while a question of the chat or of a Worker waits', async () => {
    const r = make();
    r.session.status = 'working';
    expect(await r.fresh.maybeStart('tl')).toBe(false);
    r.session.status = 'needs_you';
    expect(await r.fresh.maybeStart('tl')).toBe(false);
    r.session.status = 'idle';
    r.opts.requestOpen = true;
    expect(await r.fresh.maybeStart('tl')).toBe(false);
    r.opts.requestOpen = false; r.opts.workerWaiting = true;
    expect(await r.fresh.maybeStart('tl')).toBe(false);
    expect(await r.fresh.manual('tl')).toEqual({ started: false, why: 'question' });
    r.opts.workerWaiting = false;
    expect(await r.fresh.maybeStart('tl')).toBe(true);
    expect(r.started).toEqual(['tl']);
  });

  it('after a long break a message first starts fresh, but only when the share is over the lower share', async () => {
    const r = make();
    r.opts.share = 0.2;
    expect(await r.fresh.beforeSend('tl')).toBeUndefined();
    expect(r.started).toEqual([]);
    env.tick(F.idleMs + 1);
    r.session.lastEventAt = env.deps.now() - F.idleMs - 1;
    // the 0.2 reading is older than the break but still the chat's latest: over idleShare, under contextShare
    await r.fresh.beforeSend('tl');
    expect(r.started).toEqual(['tl']);
    expect(r.rows[0]!.parts[0]).toMatchObject({ fresh: { reason: 'idle' } });
  });

  it('Start fresh now works below every limit, says why when blocked, and is refused for an agent that cannot', async () => {
    const r = make();
    r.opts.share = null;
    expect(await r.fresh.manual('tl')).toEqual({ started: true, reason: 'manual' });
    const g = make();
    (g.session as { kind: string }).kind = 'gemini';
    expect(await g.fresh.manual('tl')).toEqual({ started: false, why: 'agent' });
    const off = make();
    off.opts.allowed = false;
    expect(await off.fresh.manual('tl')).toEqual({ started: false, why: 'off' });
    expect(off.started).toEqual([]);
  });

  it('an ordinary chat is never touched; neither is a coordinator while the switch is Off', async () => {
    const r = make();
    r.opts.scope = null;
    r.fresh.turnEnded('tl');
    expect(r.opts.done).toHaveLength(0);
    expect(await r.fresh.maybeStart('tl')).toBe(false);
    expect(r.fresh.takeBrief('tl')).toBeUndefined();
    r.opts.scope = P1; r.opts.allowed = false;
    await r.fresh.beforeSend('tl');
    r.fresh.turnEnded('tl');
    expect(r.started).toEqual([]);
    expect(r.opts.done).toHaveLength(0);
    expect(r.rows).toEqual([]);
  });

  it('the brief carries open asks, the person\'s rules and nothing a model wrote', async () => {
    const r = make();
    r.asks.note({ sessionId: 'tl', text: 'Ship the pricing page' });
    r.asks.decisionNote({ sessionId: 'tl', text: 'Never deploy on Fridays', who: 'person_said' });
    r.asks.decisionNote({ sessionId: 'tl', text: 'Likes short answers', who: 'inferred' });
    const text = r.fresh.brief('tl');
    expect(text).toContain('"Ship the pricing page" (asked just now)');
    expect(text).toContain('Rules the Owner gave:\n- Never deploy on Fridays');
    expect(text).toContain('Noted by you, not confirmed (not rules):\n- Likes short answers');
  });
});
