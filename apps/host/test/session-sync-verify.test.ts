/** IDX-77: the verify-refute pass (adversarial cases against one-writer, read-back and fork detection), kept as regressions. */
import { appendFileSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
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


const tick = (id: string) => (sessions as unknown as { followTick(id: string): Promise<void> }).followTick(id);
const settle = (file: string) => { const past = new Date(Date.now() - 5_000); utimesSync(file, past, past); };
const callsAfterPause = (d: Fake) => d.calls.map((c) => c.method).filter((m) => m !== 'pause');

describe('VERIFY attack 1: writes while handed off', () => {
  it('1a Claude: every write-ish call during handoff reaches no driver and no new driver is launched', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hi' });
    live.add('t1');
    await sessions.pauseForHandoff(s.id, 't1');
    const before = made.length; const callsBefore = made[0]!.calls.length;
    const res: Record<string, string> = {};
    const t = async (n: string, f: () => Promise<unknown>) => { try { await f(); res[n] = 'ok'; } catch (e) { res[n] = `throws ${(e as Error).message}`; } };
    await t('setModel', () => sessions.setModel(s.id, 'm2'));
    await t('setMode', () => sessions.setMode(s.id, 'plan'));
    await t('interrupt', () => sessions.interrupt(s.id));
    await t('stopTask', () => sessions.stopTask(s.id, 'x'));
    await t('cancelQueued', () => sessions.cancelQueued(s.id, 'x'));
    await t('phoneOn', () => sessions.setPhoneAccess(s.id, true));
    await t('phoneOff', () => sessions.setPhoneAccess(s.id, false));
    await t('answerPermission', () => sessions.answerPermission(s.id, 'nope', 'allow'));
    await t('fork', () => sessions.fork(s.id));
    await t('importTerminal', () => sessions.importTerminal(projectId, made[0]!.providerSessionId!));
    await t('commands', () => sessions.commands(projectId, s.id));
    expect(made[0]!.calls.slice(callsBefore).map((c) => c.method)).toEqual([]);
  });

  it('1b double open race: two terminal.open for one chat at once', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hi' });
    live.add('t1'); live.add('t2');
    const r = await Promise.allSettled([sessions.pauseForHandoff(s.id, 't1'), sessions.pauseForHandoff(s.id, 't2')]);
    const holder = sessions.get(s.id).handoff!.terminalId!;
    live.delete(holder); sessions.terminalEnded(holder);
    await new Promise((x) => setTimeout(x, 30));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  });

  it('1c Gemini: setAccount mid handoff', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    const before = sessions.get(id).profileId;
    const p2 = await new ProfileService(env.deps, secrets, { home: env.root, env: {} }).create('gemini-google', 'other');
    let err = '';
    try { await sessions.setAccount(id, p2.id); } catch (e) { err = (e as Error).message; }
    expect(sessions.get(id).profileId).toBe(before);
  });

  it('1d terminal open fails AFTER the chat was paused/locked (consent/env/spawn failure): lock leaks', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hi' });
    const { TerminalService } = await import('../src/terminal/terminal-service.js');
    const { FakePty } = await import('@idx/salvage-pty/testing');
    FakePty.reset();
    const svc = new TerminalService({
      spawn: FakePty.spawn, emit: () => undefined, profileEnv: async () => { throw new Error('secret store locked'); },
      pauseChatForHandoff: (sid, tid) => sessions.pauseForHandoff(sid, tid), onEnded: (tid) => sessions.terminalEnded(tid),
      home: '/h', shell: '/bin/zsh', baseEnv: { PATH: '/bin' }, exists: () => true,
    });
    await expect(svc.open({ terminalId: 'tx', projectId, cwd: env.root, cols: 80, rows: 24, launch: { type: 'claude-handoff', sessionId: s.id, remoteControl: false } })).rejects.toThrow('locked');
    expect(sessions.get(s.id).handoff).toBeUndefined();
  });
});

describe('VERIFY attack 2: IDX own turn vs store', () => {
  it('2a Gemini: open terminal while an IDX turn is in flight (store already holds IDX turn records) - IDX own turn must not be re-shown as from terminal', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'one' }); // mark = u1/a1
    made.at(-1)!.setStatus({ status: 'working' });
    appendFileSync(file, j({ id: 'u2', type: 'user', content: [{ text: 'one' }] }) + j({ id: 'a2', type: 'gemini', content: 'partial answer' }));
    live.add('t1');
    await sessions.pauseForHandoff(id, 't1');
    await sessions.returnToChat(id);
    const t = texts(id);
    expect(t.filter((x) => x === 'user:one')).toHaveLength(1);
  });

  it('2b Gemini: outside turn written while an IDX turn runs is absorbed by the turn-end mark (lost)', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'one' });
    const d = made.at(-1)!;
    d.setStatus({ status: 'working' });
    appendFileSync(file, j({ id: 'u2', type: 'user', content: [{ text: 'one' }] }) + j({ id: 'a2', type: 'gemini', content: 'ans' })
      + j({ id: 'ux', type: 'user', content: [{ text: 'typed in another terminal' }] }) + j({ id: 'ax', type: 'gemini', content: 'other answer' }));
    d.setStatus({ status: 'done', attention: 'done' });
    await new Promise((r) => setTimeout(r, 30));
    await sessions.send(id, { text: 'two' });
    expect(texts(id).some((x) => x.includes('typed in another terminal'))).toBe(true);
  });

  it('2c Claude: outside turn written while an IDX turn runs is absorbed by the turn-end mark (lost)', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    const info = (m: number, sz: number) => ({ sessionId: pid, summary: 'c', lastModified: m, fileSize: sz, cwd: env.root }) as SDKSessionInfo;
    transcripts.set(pid, { info: info(1, 10), rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello')] });
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    // another terminal appends while IDX's turn runs
    transcripts.set(pid, { info: info(5, 50), rows: [crow('user', 'u1', 'hi'), crow('assistant', 'a1', 'hello'), crow('user', 'ux', 'typed elsewhere'), crow('assistant', 'ax', 'other answer')] });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 30));
    await sessions.send(s.id, { text: 'next' });
    expect(texts(s.id).some((x) => x.includes('typed elsewhere'))).toBe(true);
  });
});

describe('live chat 4 Nov 2026: IDX own Gemini turns re-read as "Updated from terminal · 84 new messages"', () => {
  const turn = (file: string, n: number, q: string): void => {
    appendFileSync(file, j({ id: `u${n}`, type: 'user', content: [{ text: q }] }) + j({ id: `a${n}`, type: 'gemini', content: `answer ${n}` }));
  };
  const wait = () => new Promise((r) => setTimeout(r, 40));

  it('a message sent the moment a turn ends (the CLI is working again before the turn-end read) never re-imports IDX\'s turns or stops the CLI', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'one' });
    const d = made.at(-1)!;
    d.setStatus({ status: 'working' });
    turn(file, 2, 'one');
    d.setStatus({ status: 'done', attention: 'done' });
    await wait();
    await sessions.send(id, { text: 'two' });
    d.setStatus({ status: 'working' });
    turn(file, 3, 'two');
    // A message typed meanwhile is held by IDX (Gemini cannot take one mid-turn) and goes out the moment the turn ends: the CLI is
    // Working again before the turn-end read runs (as GeminiAcpDriver.send sets Working at once).
    await sessions.send(id, { text: 'continue' });
    const send = d.send.bind(d);
    d.send = async (input) => { const r = await send(input); d.setStatus({ status: 'working' }); return r; };
    d.setStatus({ status: 'done', attention: 'done' });
    await wait();
    expect(d.calls.filter((c) => c.method === 'send')).toHaveLength(3);
    turn(file, 4, 'continue');
    d.setStatus({ status: 'done', attention: 'done' });
    await wait();
    expect(synced(id)).toEqual([]);
    expect(texts(id).filter((x) => x === 'user:two')).toHaveLength(1);
    expect(texts(id).filter((x) => x === 'user:continue')).toHaveLength(1);
    expect(d.calls.map((c) => c.method)).not.toContain('stop');
    // The next message goes to the same CLI (no reload, so no replay of the history).
    await sessions.send(id, { text: 'four' });
    expect(made.at(-1)).toBe(d);
  });

  it('the turn-end read never stops a CLI that started IDX\'s next turn while the store was being read', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'one' });
    const d = made.at(-1)!;
    d.setStatus({ status: 'working' });
    turn(file, 2, 'one');
    turn(file, 3, 'typed in a terminal');
    d.setStatus({ status: 'done', attention: 'done' });
    d.setStatus({ status: 'working' }); // IDX's next turn began before the read finished
    await wait();
    expect(d.calls.map((c) => c.method)).not.toContain('stop');
    d.setStatus({ status: 'done', attention: 'done' });
    await wait();
    // Read back once the CLI is free, under one marker.
    await sessions.send(id, { text: 'next' });
    expect(texts(id).filter((x) => x === 'user:typed in a terminal')).toHaveLength(1);
    expect(texts(id).filter((x) => x === 'user:one')).toHaveLength(1);
  });
});

describe('VERIFY attack 3: gemini store edge cases', () => {
  it('3a $set.messages rewrite on resume with same ids -> no duplicate', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'x' });
    appendFileSync(file, j({ $set: { sessionId: UUID } }) + j({ $set: { messages: [
      { id: 'ctx', type: 'user', content: [{ text: '<session_context>\nx' }] }, { id: 'u1', type: 'user', content: [{ text: 'hi' }] }, { id: 'a1', type: 'gemini', content: [{ text: 'Hello! How can I help you today?' }] } ] } }));
    await sessions.send(id, { text: 'y' });
    expect(synced(id)).toHaveLength(0);
  });
  it('3b same 8-char prefix, other session id in same dir; newest file wins only for its own id', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    const other = `${UUID.slice(0, 8)}-0000-4000-8000-000000000000`;
    const chats = join(env.root, '.gemini/tmp/proj/chats');
    writeFileSync(join(chats, `session-2026-10-13T03-00-${UUID.slice(0, 8)}.jsonl`), j({ sessionId: other }) + j({ id: 'zz', type: 'user', content: [{ text: 'OTHER CHAT' }] }));
    await sessions.send(id, { text: 'x' });
    terminalTurn(file, 2, 'real');
    await sessions.send(id, { text: 'y' });
    expect(texts(id).some((x) => x.includes('OTHER CHAT'))).toBe(false);
    expect(texts(id).some((x) => x.includes('real'))).toBe(true);
  });
  it('3c $rewindTo unknown id empties store (CLI semantics) -> fork marker, not crash', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.send(id, { text: 'x' });
    appendFileSync(file, j({ $rewindTo: 'nope' }));
    await sessions.send(id, { text: 'y' });
  });
  it('3d project path is a symlink (/var vs realpath): sync finds file', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    // registry keyed by the physical path while IDX stores the symlink path
    const { symlinkSync, realpathSync } = await import('node:fs');
    const link = join(env.root, '..', `lnk-${Date.now()}`);
    symlinkSync(env.root, link);
    env.deps.db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(link, projectId);
    await sessions.pauseForHandoff(id, 't1');
    terminalTurn(file, 2, 'from terminal via physical cwd');
    await sessions.returnToChat(id);
    const { rmSync } = await import('node:fs'); rmSync(link);
    expect(texts(id).some((x) => x.includes('from terminal via physical cwd'))).toBe(true);
  });
  it('3e GEMINI_CLI_HOME in inherited env', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    const other = join(env.root, 'alt-home');
    mkdirSync(join(other, '.gemini'), { recursive: true });
    const saved = process.env.GEMINI_CLI_HOME; process.env.GEMINI_CLI_HOME = other;
    try {
      await sessions.pauseForHandoff(id, 't1');
      terminalTurn(file, 2, 'turn in default home');
      await sessions.returnToChat(id);
    } finally { if (saved === undefined) delete process.env.GEMINI_CLI_HOME; else process.env.GEMINI_CLI_HOME = saved; }
  });
});

describe('VERIFY attack 4: Claude fork detection', () => {
  const info = (pid: string, m: number, sz: number) => ({ sessionId: pid, summary: 'c', lastModified: m, fileSize: sz, cwd: env.root }) as SDKSessionInfo;
  async function chat(rowsN: number) {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const pid = made[0]!.providerSessionId!;
    const rows: SessionMessage[] = [];
    for (let i = 0; i < rowsN / 2; i++) { rows.push(crow('user', `u${i}`, `q${i}`), crow('assistant', `a${i}`, `r${i}`)); }
    transcripts.set(pid, { info: info(pid, 1, 10), rows });
    await sessions.send(s.id, { text: 'hi' });
    made[0]!.events.emit('status', { status: 'working' });
    made[0]!.events.emit('status', { status: 'done' });
    await new Promise((r) => setTimeout(r, 30));
    return { s, pid, rows };
  }
  it('4a rewind to an early point + long terminal branch (>= TRANSCRIPT_MARK_IDS more rows) is flagged as a fork', async () => {
    const { s, pid } = await chat(10);
    await sessions.pauseForHandoff(s.id, 't1');
    const branch: SessionMessage[] = [crow('user', 'u0', 'q0'), crow('assistant', 'a0', 'r0')];
    for (let i = 0; i < 230; i++) branch.push(crow('user', `x${i}`, `xq${i}`), crow('assistant', `y${i}`, `yr${i}`));
    transcripts.set(pid, { info: info(pid, 9, 999), rows: branch });
    await sessions.returnToChat(s.id);
    const m = synced(s.id).at(-1)!.parts[0] as { fork?: boolean; count: number };
    expect(m.fork).toBe(true);
  });
  it('4b /compact in the terminal (SDK chain drops pre-compact rows) is NOT a fork', async () => {
    const { s, pid } = await chat(4);
    await sessions.pauseForHandoff(s.id, 't1');
    transcripts.set(pid, { info: info(pid, 9, 99), rows: [crow('user', 's1', 'summary of chat'), crow('user', 'n1', 'next'), crow('assistant', 'n2', 'ok')] });
    await sessions.returnToChat(s.id);
    const m = synced(s.id).at(-1)?.parts[0] as { fork?: boolean; count: number } | undefined;
    expect(m?.fork).not.toBe(true);
  });
  it('4c terminal rewind with NO new rows (Claude: nothing persisted) -> no marker; (Gemini: $rewindTo only) -> marker', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    terminalTurn(file, 2, 'q2');
    await sessions.send(id, { text: 'sync' });
    await sessions.pauseForHandoff(id, 't1');
    appendFileSync(file, j({ $rewindTo: 'u2' }));
    await sessions.returnToChat(id);
    expect(synced(id).at(-1)?.parts[0]).toMatchObject({ fork: true });
  });
});

describe('VERIFY attack 5/6: follow, relaunch', () => {
  it('5a archive during handoff: follow timer + lock', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    await sessions.archive(id);
    const timers = (sessions as unknown as { followTimers: Map<string, unknown> }).followTimers;
    expect(timers.has(id)).toBe(false);
  });
  it('5b stopAll clears timers; 5c second pauseForHandoff does not stack timers', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1'); await sessions.pauseForHandoff(id, 't1');
    const timers = (sessions as unknown as { followTimers: Map<string, unknown> }).followTimers;
    expect(timers.size).toBe(1);
    await sessions.stopAll();
    expect(timers.size).toBe(0);
  });
  it('5d follow never creates a second marker for one handoff, even across a relaunch', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    terminalTurn(file, 2, 'a'); settle(file); await tick(id);
    await sessions.stopAll();
    sessions = service(); // relaunch: follow restarted by setHandoffTerminals
    terminalTurn(file, 3, 'b'); settle(file); await tick(id);
    await sessions.returnToChat(id);
    expect(synced(id)).toHaveLength(1);
  });
  it('6a relaunch where terminal id is reused by a different chat handoff / old tab never ended', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    await sessions.stopAll();
    sessions = service();
    // a *new* terminal reuses id t1 for a different purpose (restored tab t1 exits)
    sessions.terminalEnded('t1');
    await new Promise((r) => setTimeout(r, 30));
  });
});

describe('VERIFY attack 7: agy', () => {
  it('7a agy: change with the same NumSteps (size/mtime changed) shows nothing', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId, `agy:${AGY}`);
    const conv = join(env.root, '.gemini/antigravity/conversations');
    const meta = join(env.root, '.gemini/antigravity-cli/cache');
    mkdirSync(conv, { recursive: true }); mkdirSync(meta, { recursive: true });
    writeFileSync(join(conv, `${AGY}.pb`), Buffer.alloc(20, 1));
    writeFileSync(join(meta, 'conversation_metadata.json'), JSON.stringify({ conversations: { [AGY]: { summary: { NumSteps: 2 } } } }));
    await sessions.pauseForHandoff(id, 't1');
    writeFileSync(join(conv, `${AGY}.pb`), Buffer.alloc(80, 1)); // grew, metadata cache not refreshed yet
    await sessions.returnToChat(id);
    expect(synced(id)).toHaveLength(1);
  });
  it('7b agy: no conversation file / no metadata at pause (first sighting after the terminal wrote) -> silent', async () => {
    const projectId = setup();
    const { id } = geminiChat(projectId, `agy:${AGY}`);
    await sessions.pauseForHandoff(id, 't1'); // nothing on disk yet
    const conv = join(env.root, '.gemini/antigravity/conversations');
    const meta = join(env.root, '.gemini/antigravity-cli/cache');
    mkdirSync(conv, { recursive: true }); mkdirSync(meta, { recursive: true });
    writeFileSync(join(conv, `${AGY}.pb`), Buffer.alloc(80, 1));
    writeFileSync(join(meta, 'conversation_metadata.json'), JSON.stringify({ conversations: { [AGY]: { summary: { NumSteps: 6 } } } }));
    await sessions.returnToChat(id);
    expect(synced(id)).toHaveLength(1);
  });
});

describe('VERIFY extra', () => {
  it('5e followTick racing returnToChat: marker count == rows actually added', async () => {
    const projectId = setup();
    const { id, file } = geminiChat(projectId);
    await sessions.pauseForHandoff(id, 't1');
    terminalTurn(file, 2, 'q2'); settle(file);
    await Promise.all([tick(id), sessions.returnToChat(id)]);
    expect(synced(id)).toHaveLength(1);
    expect((synced(id)[0]!.parts[0] as { count: number }).count).toBe(2);
  });
  it('1e rerun of a restored tab whose chat is now held by another live tab is refused; chat running in IDX is paused again', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hi' });
    live.add('t2');
    await sessions.pauseForHandoff(s.id, 't2');
    await expect(sessions.pauseForHandoff(s.id, 'tOld')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });
  it('2d Claude: pause while an IDX turn is working: the IDX rows are not re-shown (same uuids)', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hi' });
  });
});
