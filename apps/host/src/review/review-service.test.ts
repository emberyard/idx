import { execFileSync } from 'node:child_process';
import { hiddenContext } from '@idx/protocol/cli-markup';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SendInput } from '@idx/protocol/driver';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { SNAPSHOTS } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import type { Message } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeDriver } from '../sessions/fake-driver.js';
import { makeSessionEnv, type SessionEnv } from '../../test/session-env.js';

/**
 * IDX-1166 lane B: the host side of reviewing what an agent changed, through the session service the router calls
 * (`session.changes`, `session.revert`, `session.revertUndo`, `review.*`). Scratch folders and fake CLIs only.
 */

let env: SessionEnv;
let snapshotsOn = false;
afterEach(async () => { await env.sessions.stopAll(); await env.sessions.turnSnaps.settled(); env.cleanup(); snapshotsOn = false; });

class ShellFake extends FakeDriver {
  cwd = '';
  override async start(opts: Parameters<FakeDriver['start']>[0]): Promise<void> { this.cwd = opts.cwd; await super.start(opts); }
  override async send(input: SendInput): Promise<{ messageId: string }> {
    const id = `u-${Math.random().toString(36).slice(2)}`;
    const emit = this.events.emit.bind(this.events);
    emit('message', { id, sessionId: this.sessionId, role: 'user', parts: [{ type: 'text', text: input.text }], ts: 1 });
    emit('status', { status: 'working' });
    emit('message', { id: `a-${id}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: 'ok' }], ts: 1 });
    for (const line of input.text.split(';').map((x) => x.trim())) {
      const w = /^write (\S+) (.*)$/.exec(line);
      if (w) writeFileSync(join(this.cwd, w[1]!), w[2]!.replace(/\\n/g, '\n'));
    }
    emit('status', { status: 'done', attention: 'done' });
    return { messageId: id };
  }
}

function setup(opts: { snapshots?: boolean; git?: boolean } = {}): { folder: string } {
  snapshotsOn = opts.snapshots === true;
  env = makeSessionEnv({ labs: { allows: (id) => id === SNAPSHOTS.labId && snapshotsOn } });
  const folder = join(env.root, 'repo');
  mkdirSync(folder);
  if (opts.git === true) {
    const g = (...a: string[]): void => { execFileSync('git', ['-C', folder, ...a], { stdio: 'pipe' }); };
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 't@example.com');
    g('config', 'user.name', 'T');
    g('config', 'commit.gpgsign', 'false');
  }
  env.projects.create({ path: folder });
  return { folder };
}

async function chat(folder: string): Promise<{ sid: string; d: FakeDriver }> {
  const project = env.projects.list().find((p) => p.path === folder)!;
  const s = await env.sessions.create({ projectId: project.id, kind: 'claude' });
  return { sid: s.id, d: env.lastDriver() };
}

let n = 0;
/** One Claude-like turn: the prompt, the pre-edit hook for each file, the writes, and the turn summary that lists them. */
async function claudeTurn(sid: string, d: FakeDriver, folder: string, edits: Record<string, string | null>): Promise<{ summary: string }> {
  const id = `turn:r${++n}`;
  d.events.emit('message', { id: `p${n}`, sessionId: sid, role: 'user', parts: [{ type: 'text', text: `do ${n}` }], ts: 10 * n });
  for (const f of Object.keys(edits)) d.events.emit('fileWillChange', { path: join(folder, f), toolUseId: `tu${n}-${f}` });
  for (const [f, v] of Object.entries(edits)) {
    if (v === null) rmSync(join(folder, f)); else { mkdirSync(join(folder, f, '..'), { recursive: true }); writeFileSync(join(folder, f), v); }
  }
  d.events.emit('message', { id, sessionId: sid, role: 'system', ts: 10 * n + 5, parts: [{ type: 'worked', durationMs: 5, toolCount: 1 }, { type: 'files_changed', files: Object.keys(edits).map((f) => ({ path: join(folder, f), add: 1, del: 1 })) }] });
  await expect.poll(() => env.sessions.messages(sid).messages.find((m) => m.id === id)?.parts.find((p) => p.type === 'files_changed')).toMatchObject({ diff: true });
  return { summary: id };
}

const sendCalls = (d: FakeDriver): Array<{ text: string; context?: string }> => d.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });
const textOf = (m: Message | undefined): string => (m?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
const read = (folder: string, f: string): string => readFileSync(join(folder, f), 'utf8');

const NINE = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n';
const NINE_EDITED = 'one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\nnine\nTEN\n';

describe('session.changes: this turn', () => {
  it('lists the turn\'s files with status, rename, hunk hashes, generated and the chat\'s own files', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), NINE);
    writeFileSync(join(folder, 'gone.txt'), 'bye\n');
    writeFileSync(join(folder, 'old.txt'), 'moved\nbytes\n');
    writeFileSync(join(folder, 'package-lock.json'), '{}\n');
    const { sid, d } = await chat(folder);
    // old.txt → new.txt is a rename, written in one turn with the pre-edit hook on both
    d.events.emit('message', { id: 'p0', sessionId: sid, role: 'user', parts: [{ type: 'text', text: 'go' }], ts: 1 });
    for (const f of ['a.txt', 'gone.txt', 'old.txt', 'new.txt', 'made.txt', 'package-lock.json']) d.events.emit('fileWillChange', { path: join(folder, f), toolUseId: `t-${f}` });
    writeFileSync(join(folder, 'a.txt'), NINE_EDITED);
    rmSync(join(folder, 'gone.txt'));
    rmSync(join(folder, 'old.txt'));
    writeFileSync(join(folder, 'new.txt'), 'moved\nbytes\n');
    writeFileSync(join(folder, 'made.txt'), 'fresh\n');
    writeFileSync(join(folder, 'package-lock.json'), '{"x":1}\n');
    const files = ['a.txt', 'gone.txt', 'old.txt', 'new.txt', 'made.txt', 'package-lock.json'].map((f) => ({ path: join(folder, f), add: 1, del: 1 }));
    d.events.emit('message', { id: 'turn:one', sessionId: sid, role: 'system', ts: 5, parts: [{ type: 'worked', durationMs: 1, toolCount: 1 }, { type: 'files_changed', files }] });
    await expect.poll(() => env.sessions.messages(sid).messages.find((m) => m.id === 'turn:one')?.parts.at(-1)).toMatchObject({ diff: true });
    const r = await env.sessions.review.changes({ sessionId: sid, scope: 'turn', messageId: 'turn:one' });
    expect(r.source).toBe('turn');
    expect(r.base.label).toBe('Before turn 1');
    const by = Object.fromEntries(r.files.map((f) => [f.path, f]));
    expect(by['a.txt']).toMatchObject({ status: 'modified' });
    expect(by['a.txt']!.hunkHashes).toHaveLength(2);
    expect(by['gone.txt']).toMatchObject({ status: 'deleted' });
    expect(by['made.txt']).toMatchObject({ status: 'added' });
    expect(by['new.txt']).toMatchObject({ status: 'renamed', oldPath: 'old.txt' });
    expect(by['old.txt']).toBeUndefined();
    expect(by['package-lock.json']).toMatchObject({ generated: true });
    expect(by['a.txt']!.generated).toBeUndefined();
    expect(r.chatFiles.sort()).toEqual(['a.txt', 'gone.txt', 'made.txt', 'new.txt', 'old.txt', 'package-lock.json']);
    // no message id = the latest turn
    expect((await env.sessions.review.changes({ sessionId: sid, scope: 'turn' })).files).toHaveLength(r.files.length);
    // an unknown turn is NotFound, never an empty answer
    await expect(env.sessions.review.changes({ sessionId: sid, scope: 'turn', messageId: 'nope' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('with Turn snapshots off, a turn without copies says why; Whole chat is unavailable (snapshots off)', async () => {
    const { folder } = setup({ snapshots: false });
    const { sid } = await chat(folder);
    const turn = await env.sessions.review.changes({ sessionId: sid, scope: 'turn' });
    expect(turn.unavailable).toBe(REVIEW.copy.scopeDisabled.snapshotsOff);
    const whole = await env.sessions.review.changes({ sessionId: sid, scope: 'chat' });
    expect(whole).toMatchObject({ files: [], unavailable: REVIEW.copy.scopeDisabled.snapshotsOff, source: 'shadow' });
  });
});

describe('session.revert (this turn)', () => {
  it('refuses a hunk edited since: nothing written, with the spec\'s reason; and a path outside the folder is refused first', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), NINE);
    const { sid, d } = await chat(folder);
    const { summary } = await claudeTurn(sid, d, folder, { 'a.txt': NINE_EDITED });
    writeFileSync(join(folder, 'a.txt'), NINE_EDITED.replace('TWO', 'TWO, then the agent again'));
    const now = readFileSync(join(folder, 'a.txt'));
    const err = await env.sessions.revert(sid, summary, 'a.txt', 0).catch((e: unknown) => e as { code: number; message: string });
    expect(err).toMatchObject({ code: RpcErrorCode.Conflict, message: REVIEW.copy.revertRefused });
    expect(readFileSync(join(folder, 'a.txt')).equals(now)).toBe(true);
    // outside the chat's folder: a ".." path, an absolute path, a rename-style ".." in the middle
    writeFileSync(join(env.root, 'outside.txt'), 'outside\n');
    for (const bad of ['../outside.txt', join(env.root, 'outside.txt'), 'x/../../outside.txt']) {
      await expect(env.sessions.revert(sid, summary, bad)).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    }
    expect(read(env.root, 'outside.txt')).toBe('outside\n');
    // a link that leaves the folder
    symlinkSync(join(env.root, 'outside.txt'), join(folder, 'link.txt'));
    await expect(env.sessions.revert(sid, summary, 'link.txt')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    expect(read(env.root, 'outside.txt')).toBe('outside\n');
    // nothing was told to the agent by any of this
    expect(sendCalls(d)).toEqual([]);
  });

  it('returns an undo token; revertUndo puts the bytes back; a stale hash is a Conflict and a second undo is refused', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), NINE);
    const { sid, d } = await chat(folder);
    const { summary } = await claudeTurn(sid, d, folder, { 'a.txt': NINE_EDITED });
    const view = await env.sessions.review.changes({ sessionId: sid, scope: 'turn', messageId: summary });
    const hashes = view.files[0]!.hunkHashes!;
    await expect(env.sessions.revert(sid, summary, 'a.txt', 0, { hunkHash: 'a'.repeat(40) })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED);
    const r = await env.sessions.revert(sid, summary, 'a.txt', 1, { hunkHash: hashes[1]! });
    expect(r).toMatchObject({ path: 'a.txt', reverted: 'hunk', undoToken: expect.any(String) });
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED.replace('TEN', 'ten'));
    await expect(env.sessions.review.revertUndo({ sessionId: sid, undoToken: '../../etc' })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    expect(await env.sessions.review.revertUndo({ sessionId: sid, undoToken: r.undoToken })).toEqual({ path: 'a.txt' });
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED);
    await expect(env.sessions.review.revertUndo({ sessionId: sid, undoToken: r.undoToken })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });
});

describe('the note the agent gets after a revert', () => {
  it('is sent only with the owner\'s next message, once, in front of it; nothing goes to the agent by itself', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), 'x\n');
    writeFileSync(join(folder, 'b.txt'), NINE);
    const { sid, d } = await chat(folder);
    const { summary } = await claudeTurn(sid, d, folder, { 'a.txt': 'y\n', 'b.txt': NINE_EDITED });
    await env.sessions.revert(sid, summary, 'a.txt');
    await env.sessions.revert(sid, summary, 'b.txt', 0);
    expect(sendCalls(d)).toEqual([]);
    const note = env.sessions.review.get(sid).note!;
    expect(note).toBe(`${REVIEW.copy.agentNote.head} a.txt: whole file put back to before reply 1. b.txt: change 1 of 2 put back (lines 1-5). ${REVIEW.copy.agentNote.tail}`);
    expect(note).toBe('Note from IDX: since your last reply the owner reverted some of your changes. a.txt: whole file put back to before reply 1. b.txt: change 1 of 2 put back (lines 1-5). Re-read these files before editing them again.');
    await env.sessions.send(sid, { text: 'now carry on' });
    const first = sendCalls(d)[0]!;
    expect(first.text).toBe('now carry on');
    // the agent reads context, a blank line, then the owner's words
    expect(first.context).toBe(hiddenContext(note));
    expect(`${note}\n\n${first.text}`).toBe(REVIEW.copy.agentNote.build(['a.txt: whole file put back to before reply 1.', 'b.txt: change 1 of 2 put back (lines 1-5).'], 'now carry on'));
    // the transcript shows the owner's message as typed, with the note part above it
    const sent = env.sessions.messages(sid).messages.find((m) => m.role === 'user' && textOf(m) === 'now carry on')!;
    expect(sent.parts.map((p) => p.type)).toEqual(['agent_note', 'text']);
    expect(sent.parts[0]).toMatchObject({ type: 'agent_note', text: note });
    // exactly once
    expect(env.sessions.review.get(sid).note).toBeNull();
    await env.sessions.send(sid, { text: 'and again' });
    expect(sendCalls(d)[1]!.context ?? '').not.toContain('Note from IDX');
  });

  it('merges reverts into one note (newest wins per file, two single changes both stay) and an undone revert removes its own entry', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), NINE);
    writeFileSync(join(folder, 'b.txt'), 'b1\n');
    const { sid, d } = await chat(folder);
    const { summary } = await claudeTurn(sid, d, folder, { 'a.txt': NINE_EDITED, 'b.txt': 'b2\n' });
    const first = await env.sessions.revert(sid, summary, 'a.txt', 0);
    const second = await env.sessions.revert(sid, summary, 'a.txt', 1);
    const whole = await env.sessions.revert(sid, summary, 'b.txt');
    let note = env.sessions.review.get(sid).note!;
    expect(note.match(/Note from IDX/g)).toHaveLength(1);
    expect(note).toContain('a.txt: change 1 of 2 put back (lines 1-5).');
    expect(note).toContain('a.txt: change 2 of 2 put back (lines 7-10).');
    expect(note).toContain('b.txt: whole file put back to before reply 1.');
    // a later revert of the same file as a whole replaces its earlier entries
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: second.undoToken });
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: first.undoToken }).catch(() => undefined);
    note = env.sessions.review.get(sid).note!;
    expect(note).not.toContain('a.txt: change 2 of 2');
    expect(note).toContain('b.txt');
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: whole.undoToken });
    expect(env.sessions.review.get(sid).note).toBeNull();
    await env.sessions.send(sid, { text: 'hello' });
    expect(sendCalls(d)[0]!.context ?? '').toBe('');
  });

  it('a CLI that takes no hidden context gets the note in its text; the chat still shows what the owner typed', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), 'x\n');
    const { sid, d } = await chat(folder);
    d.acceptsContext = false;
    const { summary } = await claudeTurn(sid, d, folder, { 'a.txt': 'y\n' });
    await env.sessions.revert(sid, summary, 'a.txt');
    const note = env.sessions.review.get(sid).note!;
    await env.sessions.send(sid, { text: 'go on' });
    expect(sendCalls(d)[0]!.text).toBe(`${note}\n\ngo on`);
    const sent = env.sessions.messages(sid).messages.find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'agent_note'))!;
    expect(sent.parts.map((p) => p.type)).toEqual(['agent_note', 'text']);
    expect(textOf(sent)).toBe('go on');
  });
});

describe('a message IDX holds while the agent is busy', () => {
  it('gets the note in front of it and its comments part when it is finally delivered, and nothing before', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const folder = env.root;
    writeFileSync(join(folder, 'a.txt'), 'x\n');
    mkdirSync(join(folder, 'src'));
    writeFileSync(join(folder, 'src', 'a.py'), 'print(1)\n');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    const d = env.lastDriver();
    await env.sessions.send(s.id, { text: '!hold long job' }); // the turn runs
    const { summary } = await claudeTurn(s.id, d, folder, { 'a.txt': 'y\n' });
    await env.sessions.revert(s.id, summary, 'a.txt');
    const c = env.sessions.review.comment({ sessionId: s.id, op: 'add', comment: { path: 'src/a.py', side: 'new', line: 1, endLine: 1, lineText: ['print(1)'], text: 'use logging' } });
    const { messageId } = await env.sessions.review.sendComments({ sessionId: s.id, ids: [c.id] });
    expect(sendCalls(d).map((x) => x.text)).toEqual(['!hold long job']); // held: the agent has not been told anything yet
    const held = env.sessions.messages(s.id).messages.find((m) => m.id === messageId)!;
    expect(held).toMatchObject({ queued: true, heldBy: 'host' });
    expect(held.parts.at(-1)).toMatchObject({ type: 'review_comments', items: [{ path: 'src/a.py', text: 'use logging' }] });
    expect(env.sessions.review.get(s.id).note).not.toBeNull(); // still waiting
    d.setStatus({ status: 'idle' });
    await new Promise((r) => setTimeout(r, 50));
    const sent = sendCalls(d).at(-1)!;
    expect(sent.context).toContain('a.txt: whole file put back to before reply 1.');
    const delivered = env.sessions.messages(s.id).messages.find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'review_comments'))!;
    expect(delivered.parts.map((p) => p.type)).toEqual(['agent_note', 'text', 'review_comments']);
    expect(delivered.parts.at(-1)).toMatchObject({ items: [{ id: c.id }] });
    expect(env.sessions.review.get(s.id)).toMatchObject({ note: null });
    expect(env.sessions.review.get(s.id).comments[0]).toMatchObject({ state: 'sent', messageId: delivered.id });
  });
});

describe('line comments', () => {
  const add = (sid: string, c: { path: string; line: number; endLine?: number; side?: 'old' | 'new'; lineText: string[]; text: string }) => env.sessions.review.comment({
    sessionId: sid, op: 'add', comment: { path: c.path, side: c.side ?? 'new', line: c.line, endLine: c.endLine ?? c.line, lineText: c.lineText, text: c.text },
  });

  it('are drafts until sent; the message the agent gets equals the spec text byte for byte; sent ones carry a review_comments part', async () => {
    const { folder } = setup();
    mkdirSync(join(folder, 'src'));
    writeFileSync(join(folder, 'src', 'sort.py'), `${'#\n'.repeat(11)}return all(values[i] <= values[i + 1] for i in range(len(values) - 1))\n`);
    writeFileSync(join(folder, 'README.md'), '# T\n\n## Usage\n');
    const { sid, d } = await chat(folder);
    const c1 = add(sid, { path: 'src/sort.py', line: 12, lineText: ['return all(values[i] <= values[i + 1] for i in range(len(values) - 1))'], text: 'Use zip here; this reads twice.' });
    const c2 = add(sid, { path: 'src/sort.py', line: 20, endLine: 24, side: 'old', lineText: ['assert is_sorted([1, 2, 3])', 'a', 'b', 'c', 'd', 'e', 'f'], text: 'Keep these asserts.' });
    const c3 = add(sid, { path: 'README.md', line: 3, lineText: ['## Usage'], text: 'Add one example.' });
    expect((await c1).state).toBe('draft');
    expect(sendCalls(d)).toEqual([]); // a draft is never sent on its own
    const ids = [(await c1).id, (await c2).id, (await c3).id];
    const sent = await env.sessions.review.sendComments({ sessionId: sid, ids });
    const expected = [
      'Review comments on your changes (3). Address each one, then reply with what you changed for each number.',
      '',
      '1. src/sort.py, line 12:',
      '   > return all(values[i] <= values[i + 1] for i in range(len(values) - 1))',
      '   Use zip here; this reads twice.',
      '',
      '2. src/sort.py, lines 20-24 (removed lines):',
      '   > assert is_sorted([1, 2, 3])',
      '   > a',
      '   > b',
      '   > c',
      '   > d',
      '   > e',
      '   > …',
      '   Keep these asserts.',
      '',
      '3. README.md, line 3:',
      '   > ## Usage',
      '   Add one example.',
    ].join('\n');
    expect(sendCalls(d)).toHaveLength(1);
    expect(sendCalls(d)[0]!.text).toBe(expected);
    const msg = env.sessions.messages(sid).messages.find((m) => m.id === sent.messageId)!;
    expect(textOf(msg)).toBe(expected);
    expect(msg.parts.at(-1)).toMatchObject({ type: 'review_comments', items: [{ path: 'src/sort.py', line: 12, endLine: 12, text: 'Use zip here; this reads twice.' }, { endLine: 24 }, { path: 'README.md' }] });
    const got = env.sessions.review.get(sid);
    expect(got.comments.map((c) => [c.state, c.messageId])).toEqual([['sent', sent.messageId], ['sent', sent.messageId], ['sent', sent.messageId]]);
    // sent comments are not sent twice
    await expect(env.sessions.review.sendComments({ sessionId: sid, ids: [ids[0]!] })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(sendCalls(d)).toHaveLength(1);
  });

  it('add, edit, resolve, reopen, delete; refuses a path outside the folder, a backwards range, an oversized one', async () => {
    const { folder } = setup();
    const { sid } = await chat(folder);
    const c = await add(sid, { path: 'a.txt', line: 1, lineText: ['x'], text: 'one' });
    expect((await env.sessions.review.comment({ sessionId: sid, op: 'edit', comment: { id: c.id, text: 'two' } })).text).toBe('two');
    expect((await env.sessions.review.comment({ sessionId: sid, op: 'resolve', comment: { id: c.id } })).state).toBe('resolved');
    expect((await env.sessions.review.comment({ sessionId: sid, op: 'reopen', comment: { id: c.id } })).state).toBe('draft');
    await env.sessions.review.comment({ sessionId: sid, op: 'delete', comment: { id: c.id } });
    expect(env.sessions.review.get(sid).comments).toEqual([]);
    const code = (fn: () => unknown): number | undefined => { try { fn(); return undefined; } catch (e) { return (e as { code?: number }).code; } };
    expect(code(() => env.sessions.review.comment({ sessionId: sid, op: 'edit', comment: { id: 'nope', text: 'x' } }))).toBe(RpcErrorCode.NotFound);
    expect(code(() => add(sid, { path: '../x', line: 1, lineText: [], text: 'x' }))).toBe(RpcErrorCode.InvalidParams);
    expect(code(() => add(sid, { path: 'a.txt', line: 5, endLine: 2, lineText: [], text: 'x' }))).toBe(RpcErrorCode.InvalidParams);
    expect(code(() => add(sid, { path: 'a.txt', line: 1, endLine: 500, lineText: [], text: 'x' }))).toBe(RpcErrorCode.InvalidParams);
  });

  it('a sent comment whose quoted line is gone shows as outdated', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), 'keep\nline two\n');
    const { sid } = await chat(folder);
    const c = await add(sid, { path: 'a.txt', line: 2, lineText: ['line two'], text: 'rename it' });
    await env.sessions.review.sendComments({ sessionId: sid, ids: [c.id] });
    expect(env.sessions.review.get(sid).comments[0]!.state).toBe('sent');
    writeFileSync(join(folder, 'a.txt'), 'keep\nline 2 renamed\n');
    expect(env.sessions.review.get(sid).comments[0]!.state).toBe('outdated');
  });

  it('accepted marks are stored per chat, file or hunk, and toggle off', async () => {
    const { folder } = setup();
    const { sid } = await chat(folder);
    env.sessions.review.accept({ sessionId: sid, path: 'a.txt', on: true });
    env.sessions.review.accept({ sessionId: sid, path: 'b.txt', hunkHash: 'h1', on: true });
    expect(env.sessions.review.get(sid).accepted).toEqual([{ path: 'a.txt' }, { path: 'b.txt', hunkHash: 'h1' }]);
    env.sessions.review.accept({ sessionId: sid, path: 'b.txt', hunkHash: 'h1', on: false });
    expect(env.sessions.review.get(sid).accepted).toEqual([{ path: 'a.txt' }]);
    expect(() => env.sessions.review.accept({ sessionId: sid, path: '../a.txt', on: true })).toThrow();
    // nothing about accepting touched a file or the agent
    expect(existsSync(join(folder, 'a.txt'))).toBe(false);
  });
});

describe('session.changes: since last commit (git)', () => {
  const g = (folder: string, ...a: string[]): string => execFileSync('git', ['-C', folder, ...a], { stdio: 'pipe' }).toString('utf8');

  it('a folder that is not a git repository says so', async () => {
    const { folder } = setup();
    const { sid } = await chat(folder);
    expect(await env.sessions.review.changes({ sessionId: sid, scope: 'commit' })).toMatchObject({ files: [], unavailable: REVIEW.copy.scopeDisabled.notGit, source: 'git' });
  });

  it('lists uncommitted files when the project path is a symlink to the repository', async () => {
    const { folder } = setup({ git: true });
    writeFileSync(join(folder, 'notes.md'), 'Ship the button.\n');
    g(folder, 'add', '.');
    g(folder, 'commit', '-q', '-m', 'init');
    writeFileSync(join(folder, 'notes.md'), 'Ship the button in amber.\n');
    const link = join(env.root, 'via-link');
    symlinkSync(folder, link);
    env.projects.create({ path: link, name: 'via' });
    const { sid } = await chat(link);
    const r = await env.sessions.review.changes({ sessionId: sid, scope: 'commit' });
    expect(r.files.map((f) => f.path)).toEqual(['notes.md']);
    expect(r.files[0]).toMatchObject({ status: 'modified' });
  });

  it('lists modified, deleted, added and renamed files against HEAD, tags what the chat did, reverts by hunk and file, and undoes', async () => {
    const { folder } = setup({ git: true });
    writeFileSync(join(folder, 'a.txt'), NINE);
    writeFileSync(join(folder, 'c.txt'), 'c\n');
    writeFileSync(join(folder, 'r1.txt'), 'rename me\nplease\n');
    writeFileSync(join(folder, 'gen.js'), 'x\n');
    writeFileSync(join(folder, '.gitattributes'), 'gen.js linguist-generated\n');
    g(folder, 'add', '.');
    g(folder, 'commit', '-q', '-m', 'init');
    const { sid, d } = await chat(folder);
    // the chat edits a.txt and creates mine.txt; the owner (not the chat) edits gen.js, deletes c.txt, renames r1.txt, adds other.txt
    await claudeTurn(sid, d, folder, { 'a.txt': NINE_EDITED, 'mine.txt': 'mine\n' });
    writeFileSync(join(folder, 'gen.js'), 'y\n');
    rmSync(join(folder, 'c.txt'));
    rmSync(join(folder, 'r1.txt'));
    writeFileSync(join(folder, 'r2.txt'), 'rename me\nplease\n');
    writeFileSync(join(folder, 'other.txt'), 'not the chat\n');
    const r = await env.sessions.review.changes({ sessionId: sid, scope: 'commit' });
    expect(r.source).toBe('git');
    expect(r.base.label).toMatch(/^HEAD [0-9a-f]{7}$/);
    expect(r.base.sha).toBe(g(folder, 'rev-parse', 'HEAD').trim());
    const by = Object.fromEntries(r.files.map((f) => [f.path, f]));
    expect(by['a.txt']).toMatchObject({ status: 'modified', add: 2, del: 2 });
    expect(by['a.txt']!.hunkHashes).toHaveLength(2);
    expect(by['c.txt']).toMatchObject({ status: 'deleted' });
    expect(by['mine.txt']).toMatchObject({ status: 'added' });
    expect(by['other.txt']).toMatchObject({ status: 'added' });
    expect(by['r2.txt']).toMatchObject({ status: 'renamed', oldPath: 'r1.txt' });
    expect(by['gen.js']).toMatchObject({ generated: true });
    expect(by['r1.txt']).toBeUndefined();
    expect(r.chatFiles.sort()).toEqual(['a.txt', 'mine.txt']);
    // whitespace hidden: the hashes can never be used to revert
    const ws = await env.sessions.review.changes({ sessionId: sid, scope: 'commit', ignoreWhitespace: true });
    expect(ws.files.find((f) => f.path === 'a.txt')!.hunkHashes).not.toContain(by['a.txt']!.hunkHashes![0]);

    // refused, nothing written: a stale hash, a file the chat did not create (untracked), a staged add
    await expect(env.sessions.revert(sid, 'x', 'a.txt', 0, { scope: 'commit', hunkHash: 'a'.repeat(40) })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED);
    await expect(env.sessions.revert(sid, 'x', 'other.txt', undefined, { scope: 'commit' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(read(folder, 'other.txt')).toBe('not the chat\n');
    // the snapshots are off: a file the chat created is not deleted either (no copy of the folder was saved first)
    await expect(env.sessions.revert(sid, 'x', 'mine.txt', undefined, { scope: 'commit' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(read(folder, 'mine.txt')).toBe('mine\n');

    // a hunk against HEAD, then undo to the exact bytes
    const hunk = await env.sessions.revert(sid, 'x', 'a.txt', 1, { scope: 'commit', hunkHash: by['a.txt']!.hunkHashes![1]! });
    expect(hunk.reverted).toBe('hunk');
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED.replace('TEN', 'ten'));
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: hunk.undoToken });
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED);
    // the whole file back to HEAD; a deleted file back; a rename as one
    const whole = await env.sessions.revert(sid, 'x', 'a.txt', undefined, { scope: 'commit' });
    expect(read(folder, 'a.txt')).toBe(NINE);
    const back = await env.sessions.revert(sid, 'x', 'c.txt', undefined, { scope: 'commit' });
    expect(read(folder, 'c.txt')).toBe('c\n');
    const ren = await env.sessions.revert(sid, 'x', 'r2.txt', undefined, { scope: 'commit' });
    expect(existsSync(join(folder, 'r2.txt'))).toBe(false);
    expect(read(folder, 'r1.txt')).toBe('rename me\nplease\n');
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: ren.undoToken });
    expect(existsSync(join(folder, 'r1.txt'))).toBe(false);
    expect(read(folder, 'r2.txt')).toBe('rename me\nplease\n');
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: back.undoToken });
    expect(existsSync(join(folder, 'c.txt'))).toBe(false);
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: whole.undoToken });
    expect(read(folder, 'a.txt')).toBe(NINE_EDITED);
    // git itself was only read: the index and HEAD are as the owner left them
    expect(g(folder, 'log', '--oneline').trim().split('\n')).toHaveLength(1);
    expect(g(folder, 'diff', '--cached', '--name-only').trim()).toBe('');
  });

  it('a file the chat created is deleted only when a copy of the folder was saved first, and undo brings it back', async () => {
    const { folder } = setup({ git: true, snapshots: true });
    writeFileSync(join(folder, 'a.txt'), 'a\n');
    execFileSync('git', ['-C', folder, 'add', '.']);
    execFileSync('git', ['-C', folder, 'commit', '-q', '-m', 'init']);
    const { sid, d } = await chat(folder);
    await claudeTurn(sid, d, folder, { 'mine.txt': 'mine\n' });
    const r = await env.sessions.revert(sid, 'x', 'mine.txt', undefined, { scope: 'commit' });
    expect(r.reverted).toBe('file');
    expect(existsSync(join(folder, 'mine.txt'))).toBe(false);
    await env.sessions.review.revertUndo({ sessionId: sid, undoToken: r.undoToken });
    expect(read(folder, 'mine.txt')).toBe('mine\n');
    // the note for the agent says the last commit, not a turn
    await env.sessions.revert(sid, 'x', 'mine.txt', undefined, { scope: 'commit' });
    expect(env.sessions.review.get(sid).note).toContain('mine.txt: whole file put back to the last commit.');
  });
});

describe('files the CLI did not report (snapshot-sourced)', () => {
  it('a turn with no files_changed part gets one from the shadow store, marked source snapshot; This turn and Whole chat read the shadow store', async () => {
    snapshotsOn = true;
    env = makeSessionEnv({ labs: { allows: (id) => id === SNAPSHOTS.labId && snapshotsOn }, gemini: false });
    // a CLI that changes files by shell commands: a fake "gemini" with no hook and no file event
    const folder = join(env.root, 'repo');
    mkdirSync(folder);
    const project = env.projects.create({ path: folder });
    // register by swapping the gemini driver factory is not possible after construction: use the Claude-kind fake and let it write silently
    const s = await env.sessions.create({ projectId: project.id, kind: 'claude' });
    const d = env.lastDriver();
    writeFileSync(join(folder, 'notes.md'), 'v1\n');
    const silent = async (id: string, _ts: number, write: () => void): Promise<void> => {
      const ts = env.tick(50);
      d.events.emit('message', { id, sessionId: s.id, role: 'user', parts: [{ type: 'text', text: `turn ${id}` }], ts });
      d.events.emit('status', { status: 'working' });
      await env.sessions.turnSnaps.settled();
      await new Promise((r) => setTimeout(r, 30));
      write();
      d.events.emit('message', { id: `w-${id}`, sessionId: s.id, role: 'system', ts: env.tick(5), parts: [{ type: 'worked', durationMs: 5, toolCount: 1 }] });
      d.events.emit('status', { status: 'done', attention: 'done' });
      await env.sessions.turnSnaps.settled();
    };
    await silent('u1', 100, () => undefined);
    await silent('u2', 200, () => { writeFileSync(join(folder, 'notes.md'), 'v2\n'); writeFileSync(join(folder, 'new.md'), 'fresh\n'); });
    await expect.poll(() => env.sessions.messages(s.id, { limit: 500 }).messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed')).toMatchObject({ source: 'snapshot' });
    const part = env.sessions.messages(s.id, { limit: 500 }).messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed');
    expect(part && part.type === 'files_changed' ? part.files.map((f) => f.path.replace(`${realpathSync(folder)}/`, '')).sort() : []).toEqual(['new.md', 'notes.md']);
    const turn = await env.sessions.review.changes({ sessionId: s.id, scope: 'turn' });
    expect(turn.source).toBe('shadow');
    expect(turn.files.map((f) => `${f.status}:${f.path}`).sort()).toEqual(['added:new.md', 'modified:notes.md']);
    expect(turn.files.find((f) => f.path === 'notes.md')!.hunkHashes).toHaveLength(1);
    const whole = await env.sessions.review.changes({ sessionId: s.id, scope: 'chat' });
    expect(whole.source).toBe('shadow');
    expect(whole.base.label).toBe('Start of this chat');
    expect(whole.files.map((f) => f.path).sort()).toEqual(['new.md', 'notes.md']);
    // Whole chat is read only: reverting from it is not a thing the host offers (revert takes `turn` or `commit`)
    expect(whole.chatFiles).toEqual(expect.arrayContaining(['new.md']));
  });

  it('a CLI that does report its files gets no second part', async () => {
    const { folder } = setup({ snapshots: true });
    writeFileSync(join(folder, 'a.txt'), 'x\n');
    const { sid, d } = await chat(folder);
    await claudeTurn(sid, d, folder, { 'a.txt': 'y\n' });
    d.events.emit('status', { status: 'done', attention: 'done' });
    await env.sessions.turnSnaps.settled();
    await new Promise((r) => setTimeout(r, 100));
    const parts = env.sessions.messages(sid, { limit: 500 }).messages.flatMap((m) => m.parts).filter((p) => p.type === 'files_changed');
    expect(parts).toHaveLength(1);
    expect(parts[0]).not.toHaveProperty('source');
  });
});

describe('clean-up through the service', () => {
  it('removing a chat\'s data removes its review rows and undo copies', async () => {
    const { folder } = setup();
    writeFileSync(join(folder, 'a.txt'), 'x\n');
    const { sid, d } = await chat(folder);
    const { summary } = await claudeTurn(sid, d, folder, { 'a.txt': 'y\n' });
    const r = await env.sessions.revert(sid, summary, 'a.txt');
    env.sessions.review.accept({ sessionId: sid, path: 'a.txt', on: true });
    env.sessions.removeChatData(sid);
    expect(env.sessions.review.store.accepted(sid)).toEqual([]);
    expect(env.sessions.review.store.note(sid)).toBeNull();
    await expect(env.sessions.review.revertUndo({ sessionId: sid, undoToken: r.undoToken })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });
});
