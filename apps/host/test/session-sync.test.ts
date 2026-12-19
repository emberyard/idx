import { appendFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionStoreFns } from '@idx/adapter-claude';
import type { HandoffInfo, ResumeOptions } from '@idx/protocol/driver';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** IDX-77: chat ↔ terminal sync — one writer at a time, read-back on return, outside-change detection, forks. */

class Fake extends FakeDriver {
  pauses = 0;
  resumeOpts: ResumeOptions[] = [];
  async pause(): Promise<HandoffInfo> {
    this.pauses++;
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
  override async resume(opts: ResumeOptions): Promise<void> { this.resumeOpts.push(opts); await super.resume(opts); }
}

type SessionMessage = Awaited<ReturnType<SessionStoreFns['getSessionMessages']>>[number];
type SDKSessionInfo = NonNullable<Awaited<ReturnType<SessionStoreFns['getSessionInfo']>>>;
const crow = (type: 'user' | 'assistant', uuid: string, text: string): SessionMessage => ({
  type, uuid, session_id: 'p1', parent_tool_use_id: null, parent_agent_id: null,
  message: type === 'user' ? { role: 'user', content: text } : { id: `m-${uuid}`, content: [{ type: 'text', text }] },
}) as SessionMessage;

let env: TestEnv;
let sessions: SessionService;
let made: Fake[];
let closed: string[];
let live: Set<string>;
let transcripts: Map<string, { info: SDKSessionInfo; rows: SessionMessage[] }>;
let secrets: ReturnType<typeof unlockedSecrets>;
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

const UUID = '81daf9f6-c460-4cf5-ae3c-e74112e41015';
const AGY = '17dbd786-3f2f-4c9f-94e0-be359ae5f7ad';
const j = (o: unknown): string => `${JSON.stringify(o)}\n`;

function service(): SessionService {
  const profiles = new ProfileService(env.deps, secrets, { home: env.root, env: {} });
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  const fns: SessionStoreFns = {
    listSessions: (async () => []) as unknown as SessionStoreFns['listSessions'],
    getSessionInfo: (async (id: string) => transcripts.get(id)?.info) as SessionStoreFns['getSessionInfo'],
    getSessionMessages: (async (id: string) => transcripts.get(id)?.rows ?? []) as SessionStoreFns['getSessionMessages'],
  };
  const mk = (kind: 'claude' | 'gemini') => (id: string) => { const d = new Fake(id, { now: env.deps.now, kind }); made.push(d); return d; };
  const s = new SessionService({
    ...env.deps, projects, profiles, attention, home: env.root, claudeSessions: fns,
    drivers: { claude: mk('claude'), gemini: mk('gemini') },
  });
  s.setHandoffTerminals({ close: (id) => { closed.push(id); live.delete(id); }, has: (id) => live.has(id) });
  return s;
}

function setup(): string {
  env = makeTestEnv();
  made = []; closed = []; live = new Set(); transcripts = new Map();
  secrets = unlockedSecrets(env.deps);
  sessions = service();
  return new ProjectService(env.deps).list()[0]?.id ?? new ProjectService(env.deps).create({ path: env.root }).id;
}

/** A Gemini chat as IDX stores it, plus the gemini CLI's session file for it (0.63.0 layout under `home`). */
function geminiChat(projectId: string, provider = `gemini:${UUID}`): { id: string; file: string } {
  env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES ('g1', ?, 'gemini', 'gemini', 'G', 'idle', ?, 1, 1, 1)`).run(projectId, provider);
  env.deps.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m-hi', 'g1', 'user', ?, 2)`).run(JSON.stringify([{ type: 'text', text: 'hi' }]));
  const chats = join(env.root, '.gemini/tmp/proj/chats');
  mkdirSync(chats, { recursive: true });
  writeFileSync(join(env.root, '.gemini/projects.json'), JSON.stringify({ projects: { [env.root]: 'proj' } }));
  const file = join(chats, `session-2026-10-13T02-27-${UUID.slice(0, 8)}.jsonl`);
  writeFileSync(file, j({ sessionId: UUID, projectHash: 'h', kind: 'main' })
    + j({ id: 'ctx', type: 'user', content: [{ text: '<session_context>\nx' }] })
    + j({ id: 'u1', type: 'user', content: [{ text: 'hi' }] })
    + j({ id: 'a1', type: 'gemini', content: 'Hello! How can I help you today?' }));
  return { id: 'g1', file };
}
const terminalTurn = (file: string, n: number, q: string): void => {
  appendFileSync(file, j({ id: `u${n}`, type: 'user', content: [{ text: q }] }) + j({ id: `a${n}`, type: 'gemini', content: `answer ${n}` }));
};
const synced = (id: string) => sessions.messages(id, { limit: 500 }).messages.filter((m) => m.parts.some((p) => p.type === 'synced'));
const texts = (id: string) => sessions.messages(id, { limit: 500 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [`${m.role}:${p.text}`] : [])));

describe('IDX-77 single writer (all agents)', () => {
  it('Claude: handing off locks the chat until Return to chat; sends and resumes are refused meanwhile', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hi' });
    live.add('t1');
    await sessions.pauseForHandoff(s.id, 't1');
    expect(made[0]?.pauses).toBe(1);
    expect(sessions.get(s.id).handoff).toEqual({ terminalId: 't1', since: expect.any(Number) });
    await expect(sessions.send(s.id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(sessions.resume(s.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(await sessions.resumeRecent(5)).toEqual([]); // eager resume never starts a handed-off chat
    const back = await sessions.returnToChat(s.id);
    expect(back.handoff).toBeUndefined();
    expect(closed).toEqual(['t1']); // its terminal stops writing
    expect(made[0]?.calls.filter((c) => c.method === 'resume')).toHaveLength(1); // restarted from the store
    await expect(sessions.send(s.id, { text: 'again' })).resolves.toMatchObject({ messageId: expect.any(String) });
  });

  it('a second terminal tab on a chat a live tab holds is refused; a dead tab is replaced', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    live.add('t1');
    await sessions.pauseForHandoff(s.id, 't1');
    await expect(sessions.pauseForHandoff(s.id, 't2')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    live.delete('t1');
    await sessions.pauseForHandoff(s.id, 't2');
    expect(sessions.get(s.id).handoff?.terminalId).toBe('t2');
  });

  it('closing (or the CLI exiting in) the terminal tab unlocks the chat', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.pauseForHandoff(s.id, 't9');
    sessions.terminalEnded('other');
    expect(sessions.get(s.id).handoff).toBeDefined();
    sessions.terminalEnded('t9');
    await new Promise((r) => setTimeout(r, 20));
    expect(sessions.get(s.id).handoff).toBeUndefined();
    expect(closed).toEqual([]); // already gone: nothing to close
  });

  it('the lock survives a relaunch (a new host on the same database) until Return to chat', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    await sessions.stopAll();
    sessions = service(); // relaunch
    expect(sessions.get(id).handoff?.terminalId).toBe('t1');
    expect(sessions.resumeOrder(10, [id])).toEqual([]);
    await expect(sessions.send(id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await sessions.returnToChat(id);
    expect(sessions.get(id).handoff).toBeUndefined();
  });
});

describe('IDX-77 Gemini CLI sync (13 Oct report)', () => {
  it('chat → terminal turn → Return to chat: the terminal turn shows behind the marker and the CLI restarts from it', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    terminalTurn(file, 2, 'what can you do?');
    await sessions.returnToChat(id);
    const marks = synced(id);
    expect(marks).toHaveLength(1);
    expect(marks[0]!.parts[0]).toMatchObject({ type: 'synced', source: 'terminal', count: 2 });
    expect(texts(id)).toEqual(['user:hi', 'user:what can you do?', 'assistant:answer 2']);
    const g = made.at(-1)!;
    expect(g.kind).toBe('gemini');
    expect(g.resumedFrom).toEqual({ providerSessionId: `gemini:${UUID}`, fork: false });
    // A send right after is not a fork and adds no second marker (IDX's own turn is never read back as new).
    await sessions.send(id, { text: 'next' });
    expect(synced(id)).toHaveLength(1);
  });

  it('a chat handed off before IDX-77 (no mark): aligned by user turns, nothing shown twice', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    terminalTurn(file, 2, 'what can you do?'); // already in the file before IDX ever looked
    await sessions.send(id, { text: 'third' });
    expect(texts(id).filter((t) => t === 'user:what can you do?')).toHaveLength(1);
    expect(synced(id)).toHaveLength(1);
    await sessions.send(id, { text: 'fourth' });
    expect(synced(id)).toHaveLength(1);
  });

  it('outside change without a handoff is detected before send; a stale running CLI is restarted first', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'one' }); // starts the chat's CLI (mark recorded)
    const first = made.at(-1)!;
    terminalTurn(file, 5, 'from another app');
    await sessions.send(id, { text: 'two' });
    expect(synced(id)).toHaveLength(1);
    expect(first.calls.some((c) => c.method === 'stop')).toBe(true);
    expect(made.at(-1)).not.toBe(first);
    const t = texts(id);
    expect(t.indexOf('user:from another app')).toBeLessThan(t.indexOf('user:two'));
  });

  it('a terminal /rewind that went on from an earlier point shows as a branch (never silently merged)', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    terminalTurn(file, 2, 'q2');
    await sessions.send(id, { text: 'sync' }); // mark knows u2/a2 now
    appendFileSync(file, j({ $rewindTo: 'u2' }) + j({ id: 'u7', type: 'user', content: [{ text: 'other way' }] }));
    await sessions.returnToChat(id);
    const last = synced(id).at(-1)!;
    expect(last.parts[0]).toMatchObject({ fork: true, count: 1 });
  });
});

describe('IDX-77 agy (encrypted history)', () => {
  it('a changed conversation shows a marker that says why the turns are not shown', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId, `agy:${AGY}`);
    const conv = join(env.root, '.gemini/antigravity/conversations');
    const meta = join(env.root, '.gemini/antigravity-cli/cache');
    mkdirSync(conv, { recursive: true }); mkdirSync(meta, { recursive: true });
    writeFileSync(join(conv, `${AGY}.pb`), Buffer.alloc(20, 1));
    writeFileSync(join(meta, 'conversation_metadata.json'), JSON.stringify({ conversations: { [AGY]: { summary: { NumSteps: 2 } } } }));
    await sessions.pauseForHandoff(id, 't1'); // first sighting: mark only
    expect(synced(id)).toHaveLength(0);
    writeFileSync(join(conv, `${AGY}.pb`), Buffer.alloc(60, 1));
    writeFileSync(join(meta, 'conversation_metadata.json'), JSON.stringify({ conversations: { [AGY]: { summary: { NumSteps: 5 } } } }));
    await sessions.returnToChat(id);
    const m = synced(id);
    expect(m).toHaveLength(1);
    expect(m[0]!.parts[0]).toMatchObject({ count: 3, note: expect.stringContaining('encrypted') });
    await expect(sessions.send(id, { text: 'go' })).resolves.toBeDefined(); // agy resumes the latest conversation
    expect(synced(id)).toHaveLength(1);
  });
});

describe('IDX-77 Claude fork', () => {
  it('a terminal that continued from an earlier point is shown as a branch; the chat branch can be kept in a new chat', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    transcripts.set(pid, { info: { sessionId: pid, summary: 'c', lastModified: 1, fileSize: 10, cwd: env.root } as SDKSessionInfo, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello')] });
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20)); // mark recorded at leaf a1
    await sessions.pauseForHandoff(s.id, 't1');
    // The terminal rewound to u1 and answered differently: a1 is no longer on the main chain.
    transcripts.set(pid, { info: { sessionId: pid, summary: 'c', lastModified: 5, fileSize: 40, cwd: env.root } as SDKSessionInfo, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'b1', 'other answer')] });
    await sessions.returnToChat(s.id);
    const marker = synced(s.id).at(-1)!;
    expect(marker.parts[0]).toMatchObject({ fork: true, chatLeaf: 'a1' });
    const kept = await sessions.keepChatBranch(s.id, marker.id);
    expect(kept.id).not.toBe(s.id);
    const d = made.at(-1)!;
    expect(d.resumeOpts.at(-1)).toMatchObject({ providerSessionId: pid, fork: true, resumeAt: 'a1' });
    // The new chat carries only the rows above the marker (the chat's own branch).
    expect(sessions.messages(kept.id).messages.some((m) => m.parts.some((p) => p.type === 'synced'))).toBe(false);
  });
});

describe('IDX-145 CLI-internal rows are not terminal turns', () => {
  const at = (n: number) => ({ lastModified: n, fileSize: n * 10, cwd: env.root }) as unknown as SDKSessionInfo;
  // Shapes as the Agent SDK's getSessionMessages returns them after a /compact (flags from Rahul's v0.1.16 transcript).
  const flagged = (r: SessionMessage, flags: Record<string, unknown>) => ({ ...r, ...flags }) as SessionMessage;

  it('/compact run in IDX: no "Updated from terminal" marker, no raw <local-command-stdout>, no restart', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    transcripts.set(pid, { info: { ...at(1), sessionId: pid, summary: 'c' }, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello')] });
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20)); // mark at a1
    await sessions.send(s.id, { text: '/compact' });
    const compactId = sessions.messages(s.id, { limit: 500 }).messages.filter((m) => m.role === 'user').at(-1)!.id;
    // The CLI compacted: the chain now starts at its summary, then the command echo (IDX's own prompt) and its output.
    transcripts.set(pid, { info: { ...at(9), sessionId: pid, summary: 'c' }, rows: [
      flagged(crow('user', 'sum', 'This session is being continued from a previous conversation that ran out of context.'), { isCompactSummary: true, is_meta: true }),
      flagged(crow('user', compactId, '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'), { isCompletedLocalCommand: true }),
      flagged(crow('user', 'out1', '<local-command-stdout>Compacted </local-command-stdout>'), { isCompletedLocalCommand: true }),
    ] });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    await sessions.send(s.id, { text: 'next' }); // the pre-send check reads the store again
    expect(synced(s.id)).toHaveLength(0);
    expect(texts(s.id).some((t) => t.includes('local-command') || t.includes('being continued'))).toBe(false);
    expect(made[0]!.calls.some((c) => c.method === 'stop')).toBe(false);
    expect(made).toHaveLength(1);
  });

  it('a terminal turn after a local command still counts only the turn (the command output is a quiet line)', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    transcripts.set(pid, { info: { ...at(1), sessionId: pid, summary: 'c' }, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello')] });
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    transcripts.set(pid, { info: { ...at(9), sessionId: pid, summary: 'c' }, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello'),
      flagged(crow('user', 'cav', '<local-command-caveat>Caveat: …</local-command-caveat>'), { is_meta: true }),
      crow('user', 'c1', '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>'),
      crow('user', 'o1', '<local-command-stdout>Set model to \u001b[1mOpus\u001b[22m</local-command-stdout>'),
      crow('user', 'u2', 'from the terminal'), crow('assistant', 'a2', 'ok')] });
    await sessions.send(s.id, { text: 'back' });
    const marks = synced(s.id);
    expect(marks).toHaveLength(1);
    // The fake CLI stores IDX's own turn under other ids: a1 reads back (4 turns); u1 is the chat's own newest prompt (IDX-1755) and the output line is not a turn.
    expect(marks[0]!.parts[0]).toMatchObject({ type: 'synced', count: 4 });
    const all = sessions.messages(s.id, { limit: 500 }).messages;
    expect(all.find((m) => m.id === 'c1')?.parts[0]).toMatchObject({ type: 'text', text: '/model opus' });
    expect(all.find((m) => m.id === 'o1')).toMatchObject({ role: 'system', parts: [{ type: 'notice', kind: 'info', title: 'Set model to Opus' }] });
    expect(all.some((m) => m.id === 'cav')).toBe(false);
  });
});

describe('IDX-1495: a slash command sent from the chat is not "from terminal"', () => {
  const at = (n: number) => ({ lastModified: n, fileSize: n * 10, cwd: env.root }) as unknown as SDKSessionInfo;
  it('/model typed in the chat, written back by the CLI under its own id: no marker, no second bubble, a plain output line', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    const own = () => sessions.messages(s.id, { limit: 500 }).messages.filter((m) => m.role === 'user');
    await sessions.send(s.id, { text: 'hi' });
    const hiId = own().at(-1)!.id;
    transcripts.set(pid, { info: { ...at(1), sessionId: pid, summary: 'c' }, rows: [crow('user', hiId, 'hi')] });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20)); // mark at hi
    await sessions.send(s.id, { text: '/model fable' });
    // Claude Code 2.1.332 (thl): the command row gets a NEW uuid; its output wraps the model in backticks.
    transcripts.set(pid, { info: { ...at(9), sessionId: pid, summary: 'c' }, rows: [crow('user', hiId, 'hi'),
      crow('user', 'cli-c1', '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>fable</command-args>'),
      crow('user', 'cli-o1', '<local-command-stdout>Set model to `fable (claude-fable-5-2)`</local-command-stdout>')] });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    await sessions.send(s.id, { text: 'next' });
    expect(synced(s.id)).toHaveLength(0);
    expect(own().filter((m) => m.parts.some((p) => p.type === 'text' && p.text === '/model fable'))).toHaveLength(1);
    const out = sessions.messages(s.id, { limit: 500 }).messages.find((m) => m.id === 'cli-o1');
    expect(out?.parts[0]).toMatchObject({ type: 'notice', title: 'Set model to fable (claude-fable-5-2)' });
    expect(out?.parts[0]).not.toHaveProperty('detail');
  });
});

describe('IDX-1755: a message typed in the chat, delivered bundled after a task notice, is not "from terminal"', () => {
  const at = (n: number) => ({ lastModified: n, fileSize: n * 10, cwd: env.root }) as unknown as SDKSessionInfo;
  it('the CLI writes the typed text back under a new id with the notice ahead of it: no marker, no second bubble', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    const own = () => sessions.messages(s.id, { limit: 500 }).messages.filter((m) => m.role === 'user');
    await sessions.send(s.id, { text: 'hi' });
    const hiId = own().at(-1)!.id;
    transcripts.set(pid, { info: { ...at(1), sessionId: pid, summary: 'c' }, rows: [crow('user', hiId, 'hi')] });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    await sessions.send(s.id, { text: 'cotinnue' });
    transcripts.set(pid, { info: { ...at(9), sessionId: pid, summary: 'c' }, rows: [crow('user', hiId, 'hi'),
      crow('user', 'cli-b1', '<task-notification>\n<task-id>x1</task-id>\n<status>completed</status>\n</task-notification>\ncotinnue')] });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    await sessions.send(s.id, { text: 'next' });
    expect(synced(s.id)).toHaveLength(0);
    expect(own().filter((m) => m.parts.some((p) => p.type === 'text' && p.text.includes('cotinnue')))).toHaveLength(1);
  });
});

describe('IDX-77 live follow (terminal visible beside the chat)', () => {
  const tick = (id: string) => (sessions as unknown as { followTick(id: string): Promise<void> }).followTick(id);
  const settle = (file: string) => { const past = new Date(Date.now() - 5_000); utimesSync(file, past, past); };

  it('terminal turns appear while handed off (read-only, one marker), a half-written reply is completed in place', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    live.add('t1');
    await sessions.pauseForHandoff(id, 't1');
    // Mid-write (just modified): not applied yet.
    appendFileSync(file, j({ id: 'u2', type: 'user', content: [{ text: 'list files' }] })
      + j({ id: 'a2', type: 'gemini', content: '', toolCalls: [{ id: 'tc', name: 'ls', args: {}, status: 'executing' }] }));
    await tick(id);
    expect(synced(id)).toHaveLength(0);
    settle(file);
    await tick(id);
    expect(synced(id)).toHaveLength(1);
    expect(texts(id)).toContain('user:list files');
    expect(sessions.get(id).handoff).toBeDefined(); // still the terminal's turn: the chat stays locked
    // The terminal finishes the same record (tool done, text added) and asks again.
    appendFileSync(file, j({ id: 'a2', type: 'gemini', content: 'two files', toolCalls: [{ id: 'tc', name: 'ls', args: {}, status: 'success', resultDisplay: 'a b' }] })
      + j({ id: 'u3', type: 'user', content: [{ text: 'thanks' }] }));
    settle(file);
    await tick(id);
    const rows = sessions.messages(id, { limit: 500 }).messages;
    expect(rows.find((m) => m.id === 'gemini-file:a2')?.parts).toContainEqual({ type: 'text', text: 'two files' });
    expect(rows.some((m) => m.id === 'tool:tc')).toBe(true);
    await sessions.returnToChat(id);
    const marks = synced(id);
    expect(marks).toHaveLength(1); // one marker for the whole handoff
    expect(marks[0]!.parts[0]).toMatchObject({ count: 3 }); // u2, a2, u3 (a2's tool result belongs to a2)
  });

  it('IDX-117: a chat whose terminal tab has not started (relaunch, 100+ tabs) is not read until it does', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    live.add('t9');
    await sessions.pauseForHandoff(id, 't9');
    live.delete('t9'); // the app quit: the tab is restored lazily, its CLI not running yet
    appendFileSync(file, j({ id: 'u2', type: 'user', content: [{ text: 'list files' }] }));
    settle(file);
    await tick(id);
    expect(synced(id)).toHaveLength(0);
    live.add('t9'); // the tab started again
    await tick(id);
    expect(synced(id)).toHaveLength(1);
  });
});

/** IDX-488: Grok's terminal turns are read back from its session store (`sessions/<url-encoded cwd>/<id>/chat_history.jsonl`, 1.0.67). */
describe('IDX-488 Grok terminal read-back', () => {
  const GID = '01a16b85-e9e3-7693-8218-f89475d1683f';
  const savedHome = process.env.GROK_HOME;
  afterEach(() => { if (savedHome === undefined) delete process.env.GROK_HOME; else process.env.GROK_HOME = savedHome; });
  const prompt = (n: number, q: string) => j({ type: 'user', content: [{ type: 'text', text: `<user_query>\n${q}\n</user_query>` }], prompt_index: n });
  const reply = (t: string) => j({ type: 'assistant', content: t, tool_calls: [] });
  function grokChat(projectId: string): { file: string } {
    process.env.GROK_HOME = join(env.root, 'grokhome');
    env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
      VALUES ('k1', ?, 'grok', 'grok', 'K', 'idle', ?, 1, 1, 1)`).run(projectId, GID);
    env.deps.db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('m-hi', 'k1', 'user', ?, 2)`).run(JSON.stringify([{ type: 'text', text: 'hi' }]));
    const dir = join(env.root, 'grokhome/sessions', encodeURIComponent(env.root), GID);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'chat_history.jsonl');
    writeFileSync(file, j({ type: 'system', content: 'base' }) + prompt(0, 'hi') + reply('Hello!'));
    return { file };
  }
  /** Like the real `grok agent stdio`: IDX's own turn lands in the store while the turn runs. */
  let grokFile: string | undefined;
  let grokPrompts = 0;
  class GrokFake extends Fake {
    override async send(input: Parameters<Fake['send']>[0]): Promise<{ messageId: string }> {
      if (grokFile && this.autoReply) appendFileSync(grokFile, prompt(++grokPrompts, input.text) + reply(`echo: ${input.text}`));
      return super.send(input);
    }
  }
  const grokService = (autoReply = false): SessionService => new SessionService({
    ...env.deps, projects: new ProjectService(env.deps), profiles: new ProfileService(env.deps, secrets, { home: env.root, env: {} }), attention: new AttentionService(env.deps), home: env.root,
    drivers: { grok: (id: string) => { const d = new GrokFake(id, { now: env.deps.now, kind: 'grok', autoReply }); made.push(d); return d; } },
  });

  it('chat → terminal turn → Return to chat: the terminal turn shows behind the marker, the chat restarts from it', async () => {
    const projectId = setup();
    sessions = grokService();
    sessions.setHandoffTerminals({ close: (id) => { closed.push(id); live.delete(id); }, has: (id) => live.has(id) });
    const { file } = grokChat(projectId);
    live.add('t1');
    await sessions.pauseForHandoff('k1', 't1');
    appendFileSync(file, prompt(1, 'from the terminal') + reply('answer 1'));
    sessions.terminalActivity('t1', 'working');
    await sessions.returnToChat('k1');
    expect(texts('k1')).toEqual(expect.arrayContaining(['user:from the terminal', 'assistant:answer 1']));
    expect(texts('k1').filter((t) => t === 'user:hi')).toHaveLength(1); // the earlier turn is not shown twice
    const marker = synced('k1');
    expect(marker).toHaveLength(1);
    expect(marker[0]!.parts[0]).toMatchObject({ type: 'synced', source: 'terminal', count: 2 });
    expect(JSON.stringify(marker)).not.toContain("can't show"); // no "not shown here" note once the turns are shown
  });

  it('a Grok chat whose session folder is gone keeps the honest "not shown here" note', async () => {
    const projectId = setup();
    sessions = grokService();
    sessions.setHandoffTerminals({ close: (id) => { closed.push(id); live.delete(id); }, has: (id) => live.has(id) });
    grokChat(projectId);
    rmSync(join(env.root, 'grokhome'), { recursive: true, force: true });
    live.add('t1');
    await sessions.pauseForHandoff('k1', 't1');
    sessions.terminalActivity('t1', 'working');
    await sessions.returnToChat('k1');
    expect(JSON.stringify(synced('k1'))).toContain("can't show");
  });

  /**
   * IDX-650 (Rahul, 27 Oct 13:51): Grok's own timer (scheduler_create / /loop, 60 s) woke the running `grok agent stdio`
   * between his messages and ran whole turns; they reached the chat only on his next send, as "Updated from terminal", and
   * that send restarted Grok (dropping its timer). Shapes from the real store: a wake turn adds a synthetic user record (no
   * prompt_index) and the replies.
   */
  describe('IDX-650 turns Grok runs on its own', () => {
    const wake = (t: string) => j({ type: 'user', content: [{ type: 'text', text: '<system-reminder>scheduled task fired</system-reminder>' }], synthetic_reason: 'scheduled_task' })
      + j({ type: 'assistant', content: '', tool_calls: [{ id: `c-${t}`, name: 'run_terminal_command', arguments: JSON.stringify({ command: 'ssh box status' }) }] })
      + j({ type: 'tool_result', tool_call_id: `c-${t}`, content: 'loading' })
      + j({ type: 'assistant', content: t, tool_calls: [] });
    afterEach(() => { grokFile = undefined; });
    /**
     * IDX-668: wait for the turn-end mark to be recorded (the fake's reply lands, `recordMark` runs, own prompts cleared) instead of
     * a fixed 50 ms sleep: on a loaded machine the mark landed late, `wakeCheck` ("no baseline yet") skipped the tick and the
     * wake turns were never read. Capped at 10 s; throws with the state if it never settles.
     */
    const settle = async (): Promise<void> => {
      const svc = sessions as unknown as { marking: Map<string, unknown>; sentSinceMark: Map<string, unknown>; store: { getTranscriptMark(id: string): unknown } };
      const deadline = Date.now() + 10_000;
      const ready = (): boolean => svc.store.getTranscriptMark('k1') !== undefined && !svc.marking.has('k1') && !svc.sentSinceMark.has('k1');
      while (!ready()) {
        if (Date.now() > deadline) throw new Error(`Grok turn mark never settled (mark=${String(svc.store.getTranscriptMark('k1') !== undefined)} marking=${svc.marking.has('k1')} own=${svc.sentSinceMark.has('k1')})`);
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    const quiet = (file: string): void => { const past = new Date(Date.now() - 5_000); utimesSync(file, past, past); };
    const tick = (): Promise<void> => (sessions as unknown as { wakeTick: () => Promise<void> }).wakeTick();
    const stops = (): number => made.flatMap((d) => d.calls).filter((c) => c.method === 'stop').length;

    async function running(): Promise<string> {
      const projectId = setup();
      sessions = grokService(true);
      const { file } = grokChat(projectId);
      grokFile = file; grokPrompts = 0;
      await sessions.send('k1', { text: 'update me every minute' });
      await settle();
      quiet(file);
      await tick(); // IDX's own turn is never read back as new
      expect(synced('k1')).toHaveLength(0);
      return file;
    }

    it('shows them live while Grok is idle, under a calm "on its own" divider, and never restarts Grok', async () => {
      const file = await running();
      // IDX-662: the driver timed the wake turn on IDX's clock (the store has no times).
      (made[0] as unknown as { takeWakeTime: () => { ms: number; turns: number } | undefined }).takeWakeTime = () => ({ ms: 190_000, turns: 1 });
      appendFileSync(file, wake('m04 is still loading, about 3 minutes in.'));
      quiet(file);
      await tick();
      expect(texts('k1')).toContain('assistant:m04 is still loading, about 3 minutes in.');
      const marker = synced('k1');
      expect(marker).toHaveLength(1);
      // IDX-662: the count is what the person sees (one reply), not the raw rows behind the fold (a tool step + the reply).
      expect(marker[0]!.parts[0]).toMatchObject({ type: 'synced', source: 'self', count: 1 });
      const worked = sessions.messages('k1').messages.flatMap((m) => m.parts).filter((p) => p.type === 'worked');
      expect(worked).toEqual([{ type: 'worked', durationMs: 190_000, toolCount: 1 }]);
      (made[0] as unknown as { takeWakeTime: () => undefined }).takeWakeTime = () => undefined;
      expect(texts('k1').some((t) => t.includes('scheduled task fired'))).toBe(false); // Grok's own wake prompt stays hidden
      expect(stops()).toBe(0);
      expect(sessions.liveIds()).toContain('k1');
      // The next wake joins the same divider until Rahul writes again.
      appendFileSync(file, wake('SSH did not answer this minute.'));
      quiet(file);
      await tick();
      expect(synced('k1')).toHaveLength(1);
      expect(synced('k1')[0]!.parts[0]).toMatchObject({ source: 'self', count: 2 });
      // No time from the driver: no made-up figure (the turn reads "Worked · 1 step").
      expect(sessions.messages('k1').messages.flatMap((m) => m.parts).filter((p) => p.type === 'worked')).toHaveLength(1);
      expect(stops()).toBe(0);
    });

    it('a send that lands before the poll still shows them as Grok\'s own, and keeps Grok (and its timer) running', async () => {
      const file = await running();
      appendFileSync(file, wake('At 1:51 PM IST SSH did not answer.'));
      quiet(file);
      await sessions.send('k1', { text: 'status ?' });
      await settle();
      expect(texts('k1')).toContain('assistant:At 1:51 PM IST SSH did not answer.');
      expect(synced('k1')[0]!.parts[0]).toMatchObject({ source: 'self' });
      expect(stops()).toBe(0);
      expect(made).toHaveLength(1); // the same Grok process, not a restart
    });

    it('IDX-826: a message whose records Grok writes after the turn-end read (queued) is IDX\'s own, never "Continued on its own"', async () => {
      const file = await running();
      grokFile = undefined; // Grok has not written this message yet when IDX reads at the end of its turn
      await sessions.send('k1', { text: 'second question' });
      await settle();
      grokFile = file;
      appendFileSync(file, prompt(++grokPrompts, 'second question') + reply('echo: second question'));
      quiet(file);
      await tick();
      expect(synced('k1')).toHaveLength(0);
      expect(texts('k1').filter((t) => t === 'assistant:echo: second question')).toHaveLength(1); // IDX's live copy only, not a second one
      expect(texts('k1').filter((t) => t === 'user:second question')).toHaveLength(1);
      // A genuinely foreign turn after it is still shown.
      appendFileSync(file, wake('timer fired'));
      quiet(file);
      await tick();
      expect(texts('k1')).toContain('assistant:timer fired');
      expect(synced('k1')).toHaveLength(1);
    });

    it('a terminal grok holding the session still means "Updated from terminal" and a restart', async () => {
      const file = await running();
      writeFileSync(join(env.root, 'grokhome/active_sessions.json'), JSON.stringify([{ session_id: GID, pid: process.pid, pid_start: 1, cwd: env.root, opened_at: '2026-10-27T08:00:00Z' }]));
      appendFileSync(file, prompt(2, 'typed in the terminal') + reply('terminal answer'));
      quiet(file);
      await tick();
      expect(synced('k1')[0]!.parts[0]).toMatchObject({ source: 'terminal', count: 2 });
      expect(stops()).toBe(1);
    });

    it('no poll while Grok is stopped, working, or before IDX has a baseline', async () => {
      const projectId = setup();
      sessions = grokService();
      const { file } = grokChat(projectId);
      appendFileSync(file, wake('not running'));
      quiet(file);
      await tick(); // not live: nothing read
      expect(synced('k1')).toHaveLength(0);
    });
  });
});

describe('ticket 1844: a /model run in the terminal moves the chat model', () => {
  const at = (n: number) => ({ lastModified: n, fileSize: n * 10, cwd: env.root }) as unknown as SDKSessionInfo;
  const run = async (stdout: string, models = [{ value: 'opus', displayName: 'Opus', description: '', supportsAutoMode: true }, { value: 'fable', displayName: 'Fable 5.2', description: '', supportsAutoMode: true, resolvedModel: 'claude-fable-5-2' }]) => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude', model: 'opus' });
    made[0]!.models = models as never;
    const pid = made[0]!.providerSessionId!;
    transcripts.set(pid, { info: { ...at(1), sessionId: pid, summary: 'c' }, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello')] });
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    transcripts.set(pid, { info: { ...at(9), sessionId: pid, summary: 'c' }, rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello'),
      crow('user', 'c1', '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args></command-args>'),
      crow('user', 'o1', `<local-command-stdout>${stdout}</local-command-stdout>`)] });
    await sessions.send(s.id, { text: 'back' });
    return s.id;
  };
  it('the CLI\'s "Set model to <name> and saved as ..." line sets the stored model', async () => {
    const id = await run('Set model to Fable 5.2 and saved as your default for new sessions');
    expect(sessions.get(id).model).toBe('fable');
  });
  it('the id in parentheses is matched first', async () => {
    const id = await run('Set model to `whatever (claude-fable-5-2)`');
    expect(sessions.get(id).model).toBe('fable');
  });
  it('an unknown model leaves the chat model alone', async () => {
    const id = await run('Set model to Mystery 9');
    expect(sessions.get(id).model).toBe('opus');
  });
});
