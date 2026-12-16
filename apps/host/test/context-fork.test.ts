import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_FORK } from '@idx/protocol/config';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import { ForkPack, type Message } from '@idx/protocol/schemas';
import { ContextLedger } from '../src/context/context-ledger.js';
import { askOf, buildForkPack, turnsOf } from '../src/context/fork-pack.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-460 A3: the hand-off pack (quotes + sources + last turns + transcript path, capped) and parent <-> fork links. */

let env: SessionEnv | undefined;
afterEach(() => { env?.cleanup(); env = undefined; });

function setup(allowed: () => boolean = () => true, handoffAllowed?: (projectId: string) => boolean) {
  const e = makeSessionEnv({ autoReply: true, gemini: true });
  env = e;
  const store = new SessionStore(e.deps.db);
  const ledger = new ContextLedger({
    db: e.deps.db, now: e.deps.now, log: () => undefined,
    getSession: (id) => store.getSession(id), messages: (id, f, l) => store.messagesForLabels(id, f, l), permissions: (id) => store.permissionsOf(id),
    folder: () => e.root, allowed, ...(handoffAllowed ? { handoffAllowed } : {}), changed: () => undefined,
  });
  return { e, ledger };
}

let seq = 0;
const m = (role: Message['role'], text: string): Message => ({ id: `m${++seq}`, sessionId: 's', role, parts: [{ type: 'text', text }], ts: seq });

describe('IDX-460 A3 fork pack', () => {
  it('turns pair each ask with the replies after it (main thread only)', () => {
    const t = turnsOf([m('assistant', 'hi'), m('user', 'a1'), m('assistant', 'r1'), m('assistant', 'r1b'), { ...m('assistant', 'sub'), parentToolUseId: 'x' }, m('user', 'a2')]);
    expect(t).toEqual([{ ask: 'a1', replies: ['r1', 'r1b'] }, { ask: 'a2', replies: [] }]);
  });

  it('a real chat: record lines with their source, last turns verbatim, the transcript path; nothing invented', async () => {
    const { e, ledger } = setup();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'Build the IDX-460 hand-off' });
    await e.sessions.send(s.id, { text: 'then open the PR' });
    const pack = ledger.pack(s.id, '/home/.claude/projects/x/s.jsonl');
    expect(ForkPack.safeParse(pack).success).toBe(true);
    expect(pack.text).toContain(CHAT_FORK.copy.pack.heading('Claude', e.sessions.get(s.id).title, s.id));
    expect(pack.text).toContain(CHAT_FORK.copy.pack.transcript('/home/.claude/projects/x/s.jsonl'));
    // IDX-1266: the conversation itself is carried, not the record's quoted lines (they read as a task list to the next agent).
    expect(pack.text).not.toContain(CHAT_FORK.copy.pack.recorded);
    expect(pack.text).toContain(`${CHAT_FORK.copy.pack.me}: Build the IDX-460 hand-off`);
    expect(pack.text).toContain(`${CHAT_FORK.copy.pack.me}: then open the PR\n${CHAT_FORK.copy.pack.reply}: echo: then open the PR`);
    expect(pack).toMatchObject({ turns: 2, omittedTurns: 0, transcriptPath: '/home/.claude/projects/x/s.jsonl' });
    expect(pack.chars).toBeLessThanOrEqual(pack.budget);
    expect(pack.text.endsWith(CHAT_FORK.copy.pack.next)).toBe(true);
  });

  it('IDX-1269: from an earlier message, only the turns before it are carried (and no record lines); an unknown message refuses', async () => {
    const { e, ledger } = setup();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'gemini' });
    await e.sessions.send(s.id, { text: 'first ask alpha' });
    await e.sessions.send(s.id, { text: 'second ask beta' });
    const second = e.sessions.messages(s.id, { limit: 50 }).messages.find((x) => x.role === 'user' && x.parts.some((pt) => pt.type === 'text' && pt.text === 'second ask beta'))!;
    const pack = ledger.pack(s.id, null, [], second.id);
    expect(pack.text).toContain('first ask alpha');
    expect(pack.text).not.toContain('second ask beta');
    expect(pack.text).not.toContain(`## ${CHAT_FORK.copy.pack.recorded}`);
    expect(() => ledger.pack(s.id, null, [], 'nope')).toThrow(/not in this chat/);
  });

  it('respects the budget: older turns are left out and said so; a long turn is cut, never the heading', () => {
    const msgs: Message[] = [];
    for (let i = 0; i < 10; i++) { msgs.push(m('user', `ask ${i} ${'x'.repeat(300)}`)); msgs.push(m('assistant', `reply ${i}`)); }
    const p = buildForkPack({ chatId: 'c', title: 'T', cli: 'Claude', entries: [], messages: msgs, transcriptPath: null, budget: 1_200 });
    expect(p.chars).toBeLessThanOrEqual(1_200);
    expect(p.turns).toBeGreaterThan(0);
    expect(p.turns + p.omittedTurns).toBe(10);
    expect(p.text).toContain(CHAT_FORK.copy.pack.omitted(p.omittedTurns));
    expect(p.text).toContain('ask 9 ');
    expect(p.text).not.toContain('ask 0 ');
    expect(p.text).toContain(CHAT_FORK.copy.pack.noTranscript);
  });

  it('links parent and fork both ways; the link lines survive rebuilds; Labs Off refuses a pack', async () => {
    let on = true;
    const { e, ledger } = setup(() => on);
    const parent = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(parent.id, { text: 'Parent work' });
    const child = await e.sessions.create({ projectId: e.projectId, kind: 'gemini' });
    ledger.linkFork(parent.id, child.id);
    expect(ledger.forks(child.id).parent?.sessionId).toBe(parent.id);
    expect(ledger.forks(parent.id).children.map((c) => [c.sessionId, c.kind])).toEqual([[child.id, 'gemini']]);
    ledger.rebuild(parent.id); ledger.rebuild(child.id);
    expect(ledger.read({ chatId: parent.id }).entries.some((x) => x.kind === 'link' && x.text.startsWith('Forked to') && x.origin === 'user')).toBe(true);
    expect(ledger.read({ chatId: child.id }).entries.some((x) => x.kind === 'link' && x.text.startsWith('Forked from'))).toBe(true);
    expect(() => ledger.linkFork(parent.id, parent.id)).toThrow();
    on = false;
    expect(() => ledger.pack(parent.id, null)).toThrow(/off/);
  });

  it('a Limit card hand-off still builds a pack when the memory record is off, and writes no record', async () => {
    const { e, ledger } = setup(() => false, () => true);
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'gemini' });
    await e.sessions.send(s.id, { text: 'quota was reached on this chat' });
    const pack = ledger.pack(s.id, null);
    expect(pack.text).toContain('quota was reached on this chat');
    expect(ledger.read({ chatId: s.id }).entries).toEqual([]);
  });

  it('IDX-1266: newest first up to the budget; the newest ask is never cut; left-out exchanges are listed by number and first words', () => {
    const msgs: Message[] = [];
    for (let i = 0; i < 30; i++) { msgs.push(m('user', `ask ${i} ${'x'.repeat(300)}`)); msgs.push(m('assistant', `reply ${i} ${'y'.repeat(300)}`)); }
    const longest = `latest request ${'z'.repeat(CHAT_FORK.turnChars + 500)} END`;
    msgs.push(m('user', longest)); msgs.push(m('assistant', 'ok'));
    const p = buildForkPack({ chatId: 'c', title: 'T', cli: 'Claude', entries: [], messages: msgs, transcriptPath: '/t.jsonl', budget: 9_000 });
    expect(p.chars).toBeLessThanOrEqual(9_000);
    expect(p.text).toContain(longest);
    expect(p.turns + p.omittedTurns).toBe(31);
    expect(p.omittedTurns).toBeGreaterThan(0);
    expect(p.text).toContain(CHAT_FORK.copy.pack.omitted(p.omittedTurns));
    // The newest left-out exchange is listed with its number in the chat and its first words.
    expect(p.text).toContain(`- Exchange ${p.omittedTurns}: \u201Cask ${p.omittedTurns - 1} x`);
    const listed = (p.text.match(/^- Exchange \d+: /gm) ?? []).length;
    expect(listed).toBeGreaterThan(0);
    expect(listed).toBeLessThanOrEqual(CHAT_FORK.omittedListMax);
    if (p.omittedTurns > listed) expect(p.text).toContain(CHAT_FORK.copy.pack.omittedMore(p.omittedTurns - listed));
    expect(p.text.endsWith(CHAT_FORK.copy.pack.next)).toBe(true);
  });

  it('IDX-1266: more than six exchanges are carried when they fit (the budget decides, not a count)', () => {
    const msgs: Message[] = [];
    for (let i = 0; i < 12; i++) { msgs.push(m('user', `ask ${i}`)); msgs.push(m('assistant', `reply ${i}`)); }
    const p = buildForkPack({ chatId: 'c', title: 'T', cli: 'Claude', entries: [], messages: msgs, transcriptPath: null });
    expect(p).toMatchObject({ turns: 12, omittedTurns: 0 });
    expect(p.text).toContain('Me: ask 0\nReply: reply 0');
    expect(CHAT_FORK.budgetChars).toBe(CHAT_FORK.budgetTokens * CHAT_FORK.charsPerToken);
  });

  it('IDX-1266: the files the chat changed are carried when the record has none', () => {
    const p = buildForkPack({ chatId: 'c', title: 'T', cli: 'Gemini', entries: [], messages: [m('user', 'a'), m('assistant', 'b')], transcriptPath: null, files: ['src/a.ts', 'src/b.ts'], model: 'gem-pro' });
    expect(p.text).toContain(CHAT_FORK.copy.pack.files(['src/a.ts', 'src/b.ts'], 0));
    expect(p.text.split('\n')[1]).toBe(CHAT_LINK.copy.sourceLine('[T](idx://chat/c)')); // ticket 1758
    expect(p.text.split('\n')[2]).toBe(CHAT_LINK.copy.readIt);
    expect(p.text.split('\n')[3]).toBe(CHAT_FORK.copy.pack.modelThere('gem-pro'));
  });

  it('IDX-1266: a pack never carries a pack: a carried first message counts only for what was asked after it', () => {
    const inner = buildForkPack({ chatId: 'a', title: 'A', cli: 'Gemini', entries: [], messages: [m('user', 'first ask'), m('assistant', 'first reply')], transcriptPath: null });
    const msgs = [m('user', `${inner.text}\nsecond ask`), m('assistant', 'second reply')];
    const outer = buildForkPack({ chatId: 'b', title: 'B', cli: 'Grok', entries: [], messages: msgs, transcriptPath: null });
    expect(outer.text).toContain(`${CHAT_FORK.copy.pack.me}: second ask`);
    expect(outer.text).not.toContain('first ask');
    expect(outer.text.split(CHAT_FORK.copy.pack.heading('', '', '').slice(0, 20)).length).toBe(2); // one heading only
    expect(askOf('plain message')).toBe('plain message');
  });

  it('a picture on a message is named in the pack and is not dropped in silence', () => {
    const withPic: Message = { id: 'pic', sessionId: 's', role: 'user', ts: 1, parts: [{ type: 'text', text: 'see this' }, { type: 'image', path: '/tmp/dot.png' }] };
    const p = buildForkPack({ chatId: 'c', title: 'T', cli: 'Claude', entries: [], messages: [withPic, m('assistant', 'seen')], transcriptPath: null });
    expect(p.text).toContain('see this');
    expect(p.text).toContain(CHAT_FORK.copy.pack.pictures(1));
    expect(p.text).not.toContain('/tmp/dot.png');
  });

  it('IDX-1266: the pack says it is context only and asks for a plain next reply', () => {
    const p = buildForkPack({ chatId: 'c', title: 'T', cli: 'Claude', entries: [], messages: [m('user', 'hi'), m('assistant', 'Hello')], transcriptPath: null });
    expect(p.text.split('\n')[0]).toMatch(/Context only: everything needed is quoted here/);
  });
});
