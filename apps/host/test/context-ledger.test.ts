import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_MEMORY } from '@idx/protocol/config';
import { ContextEntry, ContextRecord } from '@idx/protocol/schemas';
import { ContextLedger } from '../src/context/context-ledger.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-460 A1: the memory record in the host: written after a turn, sourced, idempotent, the person's edits win, failures never reach a chat. */

let env: SessionEnv | undefined;
afterEach(() => { env?.cleanup(); env = undefined; });

function setup(o: { allowed?: () => boolean; failWrites?: boolean } = {}) {
  const changed: string[] = [];
  const logs: string[] = [];
  let ledger: ContextLedger | undefined;
  const e = makeSessionEnv({ autoReply: true, memory: { schedule: (id) => ledger?.schedule(id) } });
  env = e;
  const store = new SessionStore(e.deps.db);
  const db = o.failWrites
    ? new Proxy(e.deps.db, { get: (t, k) => (k === 'transaction' ? () => () => { throw new Error('disk full'); } : (Reflect.get(t, k) as unknown as (...a: unknown[]) => unknown)?.bind?.(t) ?? Reflect.get(t, k)) })
    : e.deps.db;
  ledger = new ContextLedger({
    db, now: e.deps.now, log: (m) => logs.push(m),
    getSession: (id) => store.getSession(id), messages: (id, f, l) => store.messagesForLabels(id, f, l), permissions: (id) => store.permissionsOf(id),
    folder: () => e.root, allowed: o.allowed ?? (() => true), changed: (sid) => changed.push(sid),
  });
  return { e, ledger, changed, logs };
}

const texts = (r: ContextRecord, kind: string): string[] => r.entries.filter((x) => x.kind === kind).map((x) => x.text);

describe('IDX-460 memory record (host)', () => {
  it('is written shortly after a turn ends (not on the send path), and every entry is sourced to a real message of the chat', async () => {
    const { e, ledger, changed } = setup();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'Build the IDX-460 record' });
    // The send returned before anything was written: the record waits for the turn to end plus the debounce.
    expect(ledger.read({ chatId: s.id }).entries).toEqual([]);
    await vi.waitFor(() => expect(changed).toContain(s.id), { timeout: CHAT_MEMORY.debounceMs + 3_000, interval: 50 });
    const rec = ledger.read({ chatId: s.id });
    expect(ContextRecord.safeParse(rec).success).toBe(true);
    expect(texts(rec, 'goal')).toEqual(['Build the IDX-460 record']);
    expect(texts(rec, 'state')).toEqual(['echo: Build the IDX-460 record']);
    expect(texts(rec, 'link')).toEqual([]); // IDX-1530: a key in the ask is not the chat's ticket (its label is)
    const ids = new Set(e.sessions.messages(s.id).messages.map((m) => m.id));
    for (const x of rec.entries) {
      expect(ContextEntry.safeParse(x).success).toBe(true);
      expect(x.origin).toBe('observed');
      expect(ids.has(x.source.messageId!), x.text).toBe(true);
    }
  }, 10_000);

  it('a rebuild is idempotent; a newer ask replaces the old latest; an edit, a pin and a delete survive every rebuild', async () => {
    const { e, ledger } = setup();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'First goal here' });
    await e.sessions.send(s.id, { text: 'second ask' });
    expect(ledger.rebuild(s.id)).toBe(true);
    expect(ledger.rebuild(s.id)).toBe(false); // nothing changed
    let rec = ledger.read({ chatId: s.id });
    expect(texts(rec, 'goal').sort()).toEqual(['First goal here', 'second ask']);
    const first = rec.entries.find((x) => x.text === 'First goal here');
    const latest = rec.entries.find((x) => x.text === 'second ask');
    ledger.update({ entryId: first!.id, text: 'Ship the record' });
    ledger.update({ entryId: latest!.id, pinned: true });
    const state = rec.entries.find((x) => x.kind === 'state')!;
    ledger.remove(state.id);
    await e.sessions.send(s.id, { text: 'third ask' });
    ledger.rebuild(s.id);
    rec = ledger.read({ chatId: s.id });
    const goals = rec.entries.filter((x) => x.kind === 'goal');
    expect(goals.find((g) => g.id === first!.id)).toMatchObject({ text: 'Ship the record', origin: 'edited' });
    expect(goals.find((g) => g.id === latest!.id)).toMatchObject({ text: 'second ask', pinned: true, origin: 'observed' }); // pinned: kept though no longer the latest
    expect(goals.map((g) => g.text)).toContain('third ask');
    expect(rec.entries.some((x) => x.id === state.id)).toBe(false); // deleted stays deleted
    expect(e.deps.db.prepare('SELECT deleted FROM context_entries WHERE id = ?').get(state.id)).toEqual({ deleted: 1 });
  });

  it('a line the person adds is marked user; with a message id it links to that message, a foreign one is refused', async () => {
    const { e, ledger } = setup();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'Use SQLite, not files' });
    const m = e.sessions.messages(s.id).messages.find((x) => x.role === 'user')!;
    const d = ledger.append({ chatId: s.id, entry: { kind: 'decision', text: 'Use SQLite, not files', messageId: m.id } });
    expect(d).toMatchObject({ origin: 'user', kind: 'decision', source: { kind: 'message', id: m.id, messageId: m.id, role: 'user' } });
    const typed = ledger.append({ chatId: s.id, entry: { kind: 'open', text: 'Ask Rahul about A3' } });
    expect(typed.source).toMatchObject({ kind: 'user', id: 'you' });
    expect(() => ledger.append({ chatId: s.id, entry: { kind: 'decision', text: 'x', messageId: 'not-here' } })).toThrow();
    ledger.rebuild(s.id);
    expect(ledger.read({ chatId: s.id }).entries.filter((x) => x.origin === 'user')).toHaveLength(2);
    ledger.remove(typed.id);
    expect(e.deps.db.prepare('SELECT COUNT(*) AS n FROM context_entries WHERE id = ?').get(typed.id)).toEqual({ n: 0 });
  });

  it('the project roll-up joins its chats, newest first, each file once', async () => {
    const { e, ledger } = setup();
    const a = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    const b = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(a.id, { text: 'Chat A work on IDX-1' });
    await e.sessions.send(b.id, { text: 'Chat B work on IDX-1' });
    ledger.rebuild(a.id); ledger.rebuild(b.id);
    // IDX-1530: a key only in the text of a message is no ticket line; the ticket of a chat is its stored label.
    expect(texts(ledger.read({ projectId: e.projectId }), 'link')).toEqual([]);
    for (const id of [a.id, b.id]) e.deps.db.prepare('UPDATE sessions SET labels = ? WHERE id = ?').run(JSON.stringify({ ticket: 'IDX-1' }), id);
    ledger.rebuild(a.id); ledger.rebuild(b.id);
    const rec = ledger.read({ projectId: e.projectId });
    expect(rec.scope).toBe('project');
    expect(rec.chats?.map((c) => c.sessionId).sort()).toEqual([a.id, b.id].sort());
    expect(texts(rec, 'goal').sort()).toEqual(['Chat A work on IDX-1', 'Chat B work on IDX-1']);
    expect(texts(rec, 'link')).toEqual([CHAT_MEMORY.copy.ticket('IDX-1')]); // once across chats
    expect(new Set(rec.entries.map((x) => x.sessionId))).toEqual(new Set([a.id, b.id]));
  });

  it('with the Labs switch Off nothing is written, and what was written stays (Off is not a cleanup)', async () => {
    let on = true;
    const { e, ledger } = setup({ allowed: () => on });
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'Build it' });
    ledger.rebuild(s.id);
    const before = ledger.read({ chatId: s.id }).entries.length;
    on = false;
    await e.sessions.send(s.id, { text: 'Another ask' });
    expect(ledger.rebuild(s.id)).toBe(false);
    expect(ledger.read({ chatId: s.id }).entries).toHaveLength(before);
  });

  it('a failing write is dropped and logged; the chat goes on and its messages are stored', async () => {
    const { e, ledger, logs } = setup({ failWrites: true });
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'Build it' });
    expect(() => ledger.rebuild(s.id)).not.toThrow();
    expect(ledger.rebuild(s.id)).toBe(false);
    expect(ledger.dropped).toBe(2);
    expect(logs.some((l) => l.includes('dropped (the chat is not affected)'))).toBe(true);
    await e.sessions.send(s.id, { text: 'still works' });
    expect(e.sessions.messages(s.id).messages.filter((m) => m.role === 'user').map((m) => m.parts[0])).toEqual([{ type: 'text', text: 'Build it' }, { type: 'text', text: 'still works' }]);
    expect(e.sessions.get(s.id).status).not.toBe('error');
  });

  it('a memory service that throws on schedule never breaks the turn', async () => {
    const e = makeSessionEnv({ autoReply: true, memory: { schedule: () => { throw new Error('boom'); } } });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'hello there' });
    await e.sessions.send(s.id, { text: 'and again' });
    expect(e.sessions.messages(s.id).messages.filter((m) => m.role === 'assistant')).toHaveLength(2);
    expect(e.sessions.get(s.id).status).toBe('done');
  });
});
