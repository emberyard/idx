import { LEAD } from '@idx/protocol/config-lead';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import { ORCHESTRATION, type GateAccount } from '@idx/protocol/config-orchestration';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, Session, SessionKind, SessionStatus } from '@idx/protocol/schemas';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrations } from '../src/db/database.js';
import { OrchestrationService, type OrchestrationDeps } from '../src/orchestration/orchestration-service.js';

/** IDX-729: Orchestration, the host service on a real database with the rest of the host replaced by a few fakes (no CLI, no spend). */
describe('migration v42 (IDX-729)', () => {
  it('adds orch_children and nothing else', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < 41; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[41]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['orch_children']);
    db.close();
  });
});

const MIN = 60_000;

function setup(opts: { started?: OrchestrationDeps['started']; cap?: number; on?: boolean; accounts?: GateAccount[]; failCreate?: boolean; work?: OrchestrationDeps['work']; brief?: (mainId: string) => string; antigravity?: (mainId: string) => boolean; agentGone?: (cli: string) => boolean; agentOff?: (cli: string) => boolean } = {}) {
  const db = new Database(':memory:');
  for (const m of migrations) db.exec(m);
  let t = 1_000_000;
  const sessions = new Map<string, Session>();
  const rows = new Map<string, Message[]>();
  const posted: Message[] = [];
  const changed: string[] = [];
  const interrupted: string[] = [];
  const created: Array<{ kind: SessionKind; profileId: string; permissionMode: string; projectId: string; meteredConsent: boolean; effort?: string | undefined }> = [];
  const sentImages: Array<string[] | undefined> = [];
  const sent: Array<[string, string]> = [];
  /** ticket 1758: every worker start ends with the lead's link and the idx_read_chat line; `sent` holds the text without it, `sentRaw` with it. */
  const sentRaw: Array<[string, string]> = [];
  let n = 0;
  const mk = (id: string, patch: Partial<Session> = {}): Session => {
    const s = { id, projectId: 'p1', profileId: 'acc1', kind: 'claude', title: id, status: 'idle', permissionMode: 'ask', createdAt: t, updatedAt: t, lastEventAt: t, pinned: false, archived: false, ...patch } as Session;
    sessions.set(id, s);
    return s;
  };
  mk('main', { permissionMode: 'accept-edits' });
  const accounts: GateAccount[] = opts.accounts ?? [{ id: 'acc1', label: 'Work', provider: 'claude', metered: false, windows: [] }];
  const svc = new OrchestrationService({
    db, now: () => t, log: () => undefined,
    lab: () => ({ on: opts.on ?? true, cap: opts.cap ?? 2 }),
    session: (id) => sessions.get(id),
    recent: (id) => rows.get(id) ?? [],
    createChild: async (p) => {
      if (opts.failCreate) throw new Error('Claude Code is not installed');
      created.push({ kind: p.kind, profileId: p.profileId, permissionMode: p.permissionMode, projectId: p.projectId, meteredConsent: p.meteredConsent, ...(p.effort ? { effort: p.effort } : {}) });
      return mk(`child${++n}`, { kind: p.kind, profileId: p.profileId, permissionMode: p.permissionMode, title: p.title });
    },
    send: async (id, text, images) => { sentRaw.push([id, text]); sent.push([id, text.replace(/\n\nSource chat: [^\n]*\nRead it with idx_read_chat[^\n]*$/, '')]); sentImages.push(images); mk(id, { ...sessions.get(id)!, status: 'working', lastEventAt: t }); },
    interrupt: async (id) => { interrupted.push(id); },
    accounts: () => accounts,
    post: (_m, message) => { posted.push(message); },
    changed: (m) => { changed.push(m); },
    ...(opts.brief ? { brief: opts.brief } : {}),
    ...(opts.started ? { started: opts.started } : {}),
    ...(opts.antigravity ? { antigravity: opts.antigravity } : {}),
    ...(opts.agentGone ? { agentGone: opts.agentGone } : {}),
    ...(opts.agentOff ? { agentOff: opts.agentOff } : {}),
    work: opts.work,
  });
  const finish = (id: string, text: string, status: SessionStatus = 'done', files: string[] = []) => {
    rows.set(id, [
      { id: `${id}-a`, sessionId: id, role: 'assistant', ts: t, parts: [{ type: 'text', text }] },
      ...(files.length ? [{ id: `${id}-f`, sessionId: id, role: 'system' as const, ts: t, parts: [{ type: 'files_changed' as const, files: files.map((path) => ({ path, status: 'modified' as const, additions: 1, deletions: 0 })) }] }] : []),
    ] as Message[]);
    mk(id, { ...sessions.get(id)!, status });
    svc.statusChanged(id, status);
  };
  return { svc, db, posted, changed, interrupted, created, sent, sentRaw, sentImages, sessions, rows, finish, mk, advance: (ms: number) => { t += ms; } };
}

const task = (extra: object = {}) => ({ mainId: 'main', task: 'Write the parser tests', cli: 'claude' as const, ...extra });

describe('OrchestrationService', () => {
  it('starts a child in the main chat\'s project with a mode no higher than the main chat\'s, and sends the task', async () => {
    const h = setup();
    const res = await h.svc.delegate(task());
    expect(res.status).toBe('started');
    expect(h.created).toEqual([{ kind: 'claude', profileId: 'acc1', permissionMode: 'accept-edits', projectId: 'p1', meteredConsent: false }]);
    expect(h.sent).toEqual([['child1', 'Write the parser tests']]);
    const board = h.svc.board('main');
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0]).toMatchObject({ state: 'working', cli: 'claude', sessionId: 'child1' });
    expect(h.changed).toContain('main');
  });

  it('ticket 1758: a worker is told which chat started it and how to read it', async () => {
    const h = setup();
    await h.svc.delegate(task());
    expect(h.sentRaw[0]![1]).toBe(`Write the parser tests\n\n${CHAT_LINK.copy.sourceLine("[main](idx://chat/main)")}\n${CHAT_LINK.copy.readIt}`);
  });

  // IDX-1587 (hand-off): what the lead chose (effort, a stricter mode, pictures and files it was given) reaches the worker's chat, also when the worker waits in the queue first.
  it('IDX-1587: effort, a stricter mode, pictures and files reach the worker; the mode never exceeds the lead\'s own', async () => {
    const h = setup({ cap: 1 });
    await h.svc.delegate(task({ effort: 'high', mode: 'plan', images: ['/img/a.png'], files: ['/docs/My Spec.pdf'] }));
    expect(h.created[0]).toMatchObject({ permissionMode: 'plan', effort: 'high' });
    expect(h.sent[0]).toEqual(['child1', 'Write the parser tests\n\n@/docs/My Spec.pdf']);
    expect(h.sentImages[0]).toEqual(['/img/a.png']);
    // a mode above the lead's own (accept-edits) is lowered to it
    await h.svc.delegate(task({ mode: 'bypass' }));
    h.finish('child1', 'ok');
    await Promise.resolve();
    expect(h.created[1]).toMatchObject({ permissionMode: 'accept-edits' });
  });

  it('IDX-1587: a queued worker keeps what the lead chose until it starts, and a note can carry pictures and files', async () => {
    const h = setup({ cap: 1 });
    await h.svc.delegate(task());
    const q = await h.svc.delegate(task({ effort: 'low', images: ['/img/b.png'], files: ['/docs/x.txt'] }));
    expect(q.status).toBe('queued');
    expect(h.created).toHaveLength(1);
    h.finish('child1', 'ok');
    await h.svc.pump();
    expect(h.created[1]).toMatchObject({ effort: 'low' });
    expect(h.sent.at(-1)).toEqual(['child2', 'Write the parser tests\n\n@/docs/x.txt']);
    expect(h.sentImages.at(-1)).toEqual(['/img/b.png']);
    const row = h.svc.board('main').rows.find((r) => r.sessionId === 'child2')!;
    await h.svc.note(row.childId, 'Also this', { images: ['/img/c.png'], files: ['/docs/y.md'] });
    expect(h.sent.at(-1)).toEqual(['child2', 'Also this\n\n@/docs/y.md']);
    expect(h.sentImages.at(-1)).toEqual(['/img/c.png']);
    await h.svc.note(row.childId, 'Plain');
    expect(h.sent.at(-1)).toEqual(['child2', 'Plain']);
    expect(h.sentImages.at(-1)).toBeUndefined();
  });

  // IDX-1574: the Agents panel reads more per worker: the model that answered, tokens in and out, steps, last activity, effort and the failed run.
  it('IDX-1574: a worker row carries what its chat reported (model, tokens in and out, steps, last activity, effort, failed run) and nothing it did not', async () => {
    const h = setup();
    await h.svc.delegate(task());
    const quiet = h.svc.board('main').rows[0]!;
    expect(quiet.tokensIn).toBeUndefined();
    expect(quiet.steps).toBeUndefined();
    expect(quiet.failedRun).toBeUndefined();
    h.mk('child1', { ...h.sessions.get('child1')!, status: 'working', lastEventAt: 1_000_500, chatOptions: { effort: 'high' } });
    h.rows.set('child1', [
      { id: 'c-1', sessionId: 'child1', role: 'assistant', ts: 1, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] },
      { id: 'c-2', sessionId: 'child1', role: 'tool', ts: 2, parts: [{ type: 'tool_result', id: 't1', output: 'ok', isError: false }] },
      { id: 'c-3', sessionId: 'child1', role: 'assistant', ts: 3, parts: [{ type: 'usage', inputTokens: 1200, outputTokens: 300, durationMs: 10, costUsd: null, totalCostUsd: null, totalTokens: 1500, model: 'model-x' }] },
      { id: 'c-4', sessionId: 'child1', role: 'assistant', ts: 4, parts: [{ type: 'tool_use', id: 't2', name: 'Bash', input: {} }, { type: 'tool_use', id: 't3', name: 'Bash', input: {} }] },
      { id: 'c-5', sessionId: 'child1', role: 'tool', ts: 5, parts: [{ type: 'tool_result', id: 't2', output: 'x', isError: true }, { type: 'tool_result', id: 't3', output: 'y', isError: true }] },
    ] as Message[]);
    const row = h.svc.board('main').rows[0]!;
    expect(row).toMatchObject({ tokensIn: 1200, tokensOut: 300, steps: 3, failedRun: 2, model: 'model-x', effort: 'high', lastActivityAt: 1_000_500 });
  });

  // Ticket 1384: a lead asks for a worker on an agent that is not installed on this Mac: nothing is made, the lead hears why in one line.
  it('never starts a worker on an agent that is not installed here; other agents still start', async () => {
    const h = setup({ agentGone: (cli: string) => cli === 'codex', accounts: [{ id: 'acc1', label: 'Work', provider: 'claude', metered: false, windows: [] }, { id: 'cx', label: 'Codex', provider: 'codex', metered: false, windows: [] }] });
    await expect(h.svc.delegate(task({ cli: 'codex' }))).rejects.toThrow(ORCHESTRATION.errors.agentGone('Codex'));
    expect(h.created).toEqual([]);
    expect((await h.svc.delegate(task())).status).toBe('started');
  });
  it('ticket 1387: a lead never starts a worker on a switched-off agent, and says it is off (not missing)', async () => {
    const h = setup({ agentOff: (cli: string) => cli === 'grok', agentGone: (cli: string) => cli === 'grok', accounts: [{ id: 'acc1', label: 'Work', provider: 'claude', metered: false, windows: [] }, { id: 'gk', label: 'Grok', provider: 'grok', metered: false, windows: [] }] });
    await expect(h.svc.delegate(task({ cli: 'grok' }))).rejects.toThrow(ORCHESTRATION.errors.agentOff('Grok'));
  });


  it('refuses when the switch is off, for a child as main, an empty or huge task, and a shell', async () => {
    await expect(setup({ on: false }).svc.delegate(task())).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    const h = setup();
    await h.svc.delegate(task());
    await expect(h.svc.delegate({ ...task(), mainId: 'child1' })).rejects.toThrow(ORCHESTRATION.errors.notMain);
    await expect(h.svc.delegate(task({ task: '   ' }))).rejects.toThrow(ORCHESTRATION.errors.badTask);
    await expect(h.svc.delegate(task({ task: 'x'.repeat(ORCHESTRATION.taskMax + 1) }))).rejects.toThrow('characters');
    await expect(h.svc.delegate(task({ cli: 'shell' }))).rejects.toThrow(ORCHESTRATION.errors.badCli);
    await expect(h.svc.delegate(task({ mainId: 'nope' }))).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('queues past the cap (first in, first out) and starts the next one when a child finishes', async () => {
    const h = setup({ cap: 1 });
    const a = await h.svc.delegate(task({ task: 'first' }));
    h.advance(1);
    const b = await h.svc.delegate(task({ task: 'second' }));
    h.advance(1);
    const c = await h.svc.delegate(task({ task: 'third' }));
    expect([a.status, b.status, c.status]).toEqual(['started', 'queued', 'queued']);
    if (b.status !== 'queued' || c.status !== 'queued') throw new Error('expected queued');
    expect(b.row.ahead).toBe(0);
    expect(c.row.ahead).toBe(1);
    expect(h.svc.board('main').rows.map((r) => [r.state, r.ahead])).toEqual([['working', undefined], ['queued', 0], ['queued', 1]]);
    h.finish('child1', 'All done.');
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.map((s) => s[1])).toEqual(['first', 'second']);
    expect(h.svc.board('main').rows.map((r) => r.state)).toEqual(['done', 'working', 'queued']);
  });

  it('waiting lists a queued worker and a worker that needs you, newest first, and leaves a working child out', async () => {
    const h = setup({ cap: 1 });
    const a = await h.svc.delegate(task({ task: 'first' }));
    h.advance(5);
    const b = await h.svc.delegate(task({ task: 'second' }));
    expect(a.status).toBe('started');
    expect(b.status).toBe('queued');
    expect(h.svc.waiting().rows.map((r) => r.task)).toEqual(['second']);
    expect(h.svc.waiting().rows[0]).toMatchObject({ state: 'queued', projectId: 'p1', ahead: 0 });
    const working = h.svc.board('main').rows.find((r) => r.state === 'working');
    h.mk(working!.sessionId!, { ...h.sessions.get(working!.sessionId!)!, status: 'needs_you' });
    const rows = h.svc.waiting().rows;
    expect(rows.map((r) => [r.task, r.state])).toEqual([['second', 'queued'], ['first', 'needs_you']]);
  });

  it('holds the machine-wide cap across main chats', async () => {
    const h = setup({ cap: 8 });
    for (let i = 0; i < ORCHESTRATION.machineMax; i++) h.mk(`m${i}`);
    for (let i = 0; i < ORCHESTRATION.machineMax; i++) await h.svc.delegate(task({ mainId: `m${i}` }));
    const extra = await h.svc.delegate(task());
    expect(extra.status).toBe('queued');
  });

  it('IDX-1329: links name every started worker with its lead, newest first; a queued worker has no chat yet and is left out', async () => {
    const h = setup({ cap: 1 });
    await h.svc.delegate(task());
    await h.svc.delegate(task());
    expect(h.svc.links().rows).toEqual([{ childId: h.svc.board('main').rows.find((r) => r.sessionId === 'child1')!.childId, mainId: 'main', sessionId: 'child1', task: task().task.replace(/\s+/g, ' ').trim() }]);
    expect(h.svc.board('main').rows.map((r) => r.state)).toContain('queued');
  });

  it('collects a finished child into one summary card in the main chat: its own words, quoted, marked as from a child', async () => {
    const h = setup();
    await h.svc.delegate(task());
    h.finish('child1', 'Added 12 tests; all pass.', 'done', ['a.test.ts', 'b.test.ts', 'a.test.ts']);
    expect(h.posted).toHaveLength(1);
    const part = h.posted[0]!.parts[0]!;
    expect(part).toMatchObject({ type: 'notice', kind: 'info', linkSessionId: 'child1', childResult: { outcome: 'done', cli: 'claude', filesChanged: 2 } });
    expect((part as { detail: string }).detail).toContain('Added 12 tests; all pass.');
    expect((part as { title: string }).title).toContain('Helper done');
    const row = h.svc.collect(h.svc.board('main').rows[0]!.childId);
    expect(row).toMatchObject({ state: 'done', result: { outcome: 'done', filesChanged: 2, text: 'Added 12 tests; all pass.' } });
    // Finishing twice (a repeated status) posts one card.
    h.svc.statusChanged('child1', 'done');
    expect(h.posted).toHaveLength(1);
  });

  it('a failed child reads Failed with its error; working again reopens it', async () => {
    const h = setup();
    await h.svc.delegate(task());
    h.mk('child1', { ...h.sessions.get('child1')!, lastError: 'API Error: overloaded' });
    h.finish('child1', '', 'error');
    expect(h.svc.board('main').rows[0]).toMatchObject({ state: 'failed', result: { outcome: 'failed', error: 'API Error: overloaded' } });
    h.mk('child1', { ...h.sessions.get('child1')!, status: 'working' });
    h.svc.statusChanged('child1', 'working');
    expect(h.svc.board('main').rows[0]!.state).toBe('working');
  });

  it('shows Needs you for a waiting child and Stuck after the silent time, and never stops it by itself', async () => {
    const h = setup();
    await h.svc.delegate(task());
    h.mk('child1', { ...h.sessions.get('child1')!, status: 'needs_you', lastEventAt: 0 });
    expect(h.svc.board('main').rows[0]!.state).toBe('needs_you');
    h.mk('child1', { ...h.sessions.get('child1')!, status: 'working', lastEventAt: 1_000_000 });
    h.advance(ORCHESTRATION.stuckMs - MIN);
    expect(h.svc.board('main').rows[0]!.state).toBe('working');
    h.advance(MIN);
    const row = h.svc.board('main').rows[0]!;
    expect(row.state).toBe('stuck');
    expect(row.lastLine).toBe(ORCHESTRATION.copy.stuckLine(10));
    expect(h.interrupted).toEqual([]);
  });

  it('stops a running child (its chat stays) and a queued one (it never starts)', async () => {
    const h = setup({ cap: 1 });
    await h.svc.delegate(task({ task: 'one' }));
    h.advance(1);
    await h.svc.delegate(task({ task: 'two' }));
    const [one, two] = h.svc.board('main').rows;
    await h.svc.stop(two!.childId);
    expect(h.svc.board('main').rows[1]!.state).toBe('stopped');
    await h.svc.stop(one!.childId);
    expect(h.interrupted).toEqual(['child1']);
    expect(h.sent.map((s) => s[1])).toEqual(['one']);
    expect(h.sessions.has('child1')).toBe(true);
    await expect(h.svc.stop('nope')).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('a start that fails ends that child as Failed with the reason, and a card; the others go on', async () => {
    const h = setup({ failCreate: true });
    const res = await h.svc.delegate(task());
    expect(res.status).toBe('started');
    expect(h.svc.board('main').rows[0]).toMatchObject({ state: 'failed', result: { error: 'Claude Code is not installed' } });
    expect(h.posted).toHaveLength(1);
  });

  describe('quota gate', () => {
    const acc = (id: string, five: number | undefined, extra: Partial<GateAccount> = {}): GateAccount => ({ id, label: id, provider: 'claude', metered: false, windows: five === undefined ? [] : [{ id: 'five_hour', percent: five }], ...extra });

    it('asks nothing below the thresholds and when usage is not reported', async () => {
      const h = setup({ accounts: [acc('acc1', 84)] });
      expect((await h.svc.delegate(task())).status).toBe('started');
      const h2 = setup({ accounts: [acc('acc1', undefined)] });
      expect((await h2.svc.delegate(task())).status).toBe('started');
    });

    it('asks (and starts nothing) when the only account is above a threshold, then starts on the person\'s confirm', async () => {
      const h = setup({ accounts: [acc('acc1', 90)] });
      const res = await h.svc.delegate(task());
      expect(res).toMatchObject({ status: 'ask', reason: 'quota', profileId: 'acc1', window: 'five_hour', percent: 90 });
      expect(h.svc.board('main').rows).toHaveLength(0);
      expect(h.created).toHaveLength(0);
      expect((await h.svc.delegate(task({ confirmQuota: true }))).status).toBe('started');
    });

    it('moves to another subscription account of the same CLI and says so; never to a metered one or another CLI', async () => {
      const h = setup({ accounts: [acc('acc1', 95), acc('acc2', 10), acc('billed', 0, { metered: true }), acc('g', 0, { provider: 'gemini' })] });
      const res = await h.svc.delegate(task());
      expect(res.status).toBe('started');
      expect(h.created[0]!.profileId).toBe('acc2');
      expect(h.svc.board('main').rows[0]!.note).toBe(ORCHESTRATION.copy.quotaSwitched('acc1', 'acc2'));
      const h2 = setup({ accounts: [acc('acc1', 95), acc('billed', 0, { metered: true })] });
      expect((await h2.svc.delegate(task())).status).toBe('ask');
    });

    it('IDX-1821: with no account named, a plan account of the CLI is picked over a billed one listed first; with only a billed one, it asks', async () => {
      const h = setup({ accounts: [acc('billed', 0, { metered: true }), acc('plan', 0)] });
      expect((await h.svc.delegate(task())).status).toBe('started');
      expect(h.created[0]!.profileId).toBe('plan');
      const h2 = setup({ accounts: [acc('billed', 0, { metered: true })] });
      expect(await h2.svc.delegate(task())).toMatchObject({ status: 'ask', reason: 'metered' });
      expect(h2.created).toEqual([]);
    });

    it('ticket 1864: with no account named, the one with most left runs it, never a signed-out or limit-reached one', async () => {
      const h = setup({ accounts: [acc('out', 0, { unusable: true }), acc('limit', undefined, { atLimit: true }), acc('some', 70), acc('room', 10)] });
      expect((await h.svc.delegate(task())).status).toBe('started');
      expect(h.created[0]!.profileId).toBe('room');
    });

    it('a metered account needs the person\'s click', async () => {
      const h = setup({ accounts: [acc('acc1', 0, { metered: true })] });
      expect(await h.svc.delegate(task())).toMatchObject({ status: 'ask', reason: 'metered' });
      expect((await h.svc.delegate(task({ allowMetered: true }))).status).toBe('started');
      expect(h.created[0]!.meteredConsent).toBe(true);
    });
  });
});

describe('account choice for a worker', () => {
  it('skips an account that cannot run workers: gemini starts on the Gemini agent\'s own account, not the Antigravity one listed first', async () => {
    const accounts: GateAccount[] = [
      { id: 'anti', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', metered: false, windows: [] },
      { id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default', metered: false, windows: [] },
    ];
    const h = setup({ accounts });
    await h.svc.delegate(task({ cli: 'gemini' }));
    expect(h.created.map((c) => c.profileId)).toEqual(['gem']);
  });
  it('a named account is used as given', async () => {
    const accounts: GateAccount[] = [
      { id: 'anti', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', metered: false, windows: [] },
      { id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default', metered: false, windows: [] },
    ];
    const h = setup({ accounts });
    await h.svc.delegate(task({ cli: 'gemini', profileId: 'anti' }));
    expect(h.created.map((c) => c.profileId)).toEqual(['anti']);
  });
});

describe('work comes back (IDX-1286)', () => {
  const info = (files: string[]) => ({ branch: 'idx/w1', folder: '/data/chat-copies/child1', base: 'abc', files: files.map((path) => ({ path, status: 'added' as const })) });
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('the card counts the files from the worker branch (a new untracked file counts, though the chat has no files-changed row), names them and the branch', async () => {
    const sealed: string[] = [];
    const h = setup({ work: { leadFolder: () => '/lead', seal: async (id, lead) => { sealed.push(`${id}@${lead}`); return info(['hello-1.txt']); }, bringIn: async () => ({ ok: true, branch: 'idx/w1', files: [], alreadyIn: false, copyRemoved: true, message: '' }) } });
    await h.svc.delegate(task());
    h.finish('child1', 'Wrote hello-1.txt.');
    await flush();
    expect(sealed).toEqual(['child1@/lead']);
    expect(h.posted).toHaveLength(1);
    expect(h.posted[0]!.parts[0]).toMatchObject({ childResult: { filesChanged: 1, files: ['hello-1.txt'], branch: 'idx/w1' } });
    expect(h.svc.collect(h.svc.board('main').rows[0]!.childId).result).toMatchObject({ filesChanged: 1, branch: 'idx/w1', folder: '/data/chat-copies/child1', files: [{ path: 'hello-1.txt', status: 'added' }] });
    // A repeated status posts no second card.
    h.svc.statusChanged('child1', 'done');
    await flush();
    expect(h.posted).toHaveLength(1);
  });

  it('bring in merges through the host, keeps the outcome on the result and tells the window; a conflict keeps nothing', async () => {
    let outcome: Awaited<ReturnType<NonNullable<OrchestrationDeps['work']>['bringIn']>> = { ok: false, reason: 'conflict', files: ['a.txt'], message: 'These files conflict: a.txt. Nothing was changed.' };
    const calls: string[] = [];
    const h = setup({ work: { leadFolder: () => '/lead', seal: async () => info(['a.txt', 'b.txt']), bringIn: async (id, lead) => { calls.push(`${id}@${lead}`); return outcome; } } });
    await h.svc.delegate(task());
    h.finish('child1', 'done');
    await flush();
    const childId = h.svc.board('main').rows[0]!.childId;
    expect(await h.svc.bringIn(childId)).toMatchObject({ ok: false, reason: 'conflict', files: ['a.txt'] });
    expect(h.svc.collect(childId).result?.broughtIn).toBeUndefined();
    outcome = { ok: true, branch: 'idx/w1', files: ['a.txt', 'b.txt'], alreadyIn: false, copyRemoved: true, message: 'Brought in 2 files from idx/w1.' };
    expect(await h.svc.bringIn(childId)).toMatchObject({ ok: true, copyRemoved: true });
    expect(h.svc.collect(childId).result?.broughtIn).toMatchObject({ files: ['a.txt', 'b.txt'], copyRemoved: true });
    expect(calls).toEqual(['child1@/lead', 'child1@/lead']);
  });

  it('bring in before the worker finished, or for a worker with no copy, says so', async () => {
    const h = setup({ work: { leadFolder: () => '/lead', seal: async () => null, bringIn: async () => ({ ok: true, branch: '', files: [], alreadyIn: false, copyRemoved: false, message: '' }) } });
    await h.svc.delegate(task());
    const childId = h.svc.board('main').rows[0]!.childId;
    await expect(h.svc.bringIn(childId)).rejects.toThrow(ORCHESTRATION.errors.noResult);
    h.finish('child1', 'done');
    await flush();
    await expect(h.svc.bringIn(childId)).rejects.toThrow(ORCHESTRATION.errors.noBranch);
  });

  it('sends a briefing ahead of the task, and still sends the task when the briefing throws', async () => {
    const h = setup({ brief: () => 'Goal: parse it' });
    await h.svc.delegate(task());
    expect(h.sent[0]?.[1]).toContain('Goal: parse it');
    expect(h.sent[0]?.[1]).toContain('Task:\nWrite the parser tests');
    const thrown = setup({ brief: () => { throw new Error('nope'); } });
    await thrown.svc.delegate(task());
    expect(thrown.sent).toEqual([['child1', 'Write the parser tests']]);
  });

  it('the per-chat switch defaults on, and off refuses a new worker', async () => {
    const h = setup();
    expect(h.svc.leadOn('main')).toBe(true);
    expect(h.svc.board('main').leadOn).toBe(true);
    h.svc.setLead('main', false);
    expect(h.svc.board('main').leadOn).toBe(false);
    await expect(h.svc.delegate(task())).rejects.toThrow(LEAD.switchOff);
    h.svc.setLead('main', true);
    expect((await h.svc.delegate(task())).status).toBe('started');
  });

  it('a note is sent to a started worker and refused for one still queued', async () => {
    const h = setup({ cap: 1 });
    await h.svc.delegate(task({ task: 'first' }));
    const second = await h.svc.delegate(task({ task: 'second' }));
    if (second.status !== 'queued') throw new Error('expected queued');
    const started = h.svc.board('main').rows.find((r) => r.state === 'working')!;
    await h.svc.note(started.childId, '  look at the tests  ');
    expect(h.sent.at(-1)).toEqual(['child1', 'look at the tests']);
    await expect(h.svc.note(second.row.childId, 'wait')).rejects.toThrow(LEAD.notStarted);
  });

  it('stop all interrupts the running worker and does not start the queued one', async () => {
    const h = setup({ cap: 1 });
    await h.svc.delegate(task({ task: 'first' }));
    await h.svc.delegate(task({ task: 'second' }));
    await h.svc.stopAll('main');
    expect(h.interrupted).toEqual(['child1']);
    expect(h.sent.map((s) => s[1])).toEqual(['first']);
    expect(h.svc.board('main').rows.map((r) => r.state)).toEqual(['stopped', 'stopped']);
  });

  it('re-run sends the same task again', async () => {
    const h = setup();
    const first = await h.svc.delegate(task());
    if (first.status !== 'started') throw new Error('expected started');
    h.finish('child1', 'done');
    const again = await h.svc.rerun(first.row.childId);
    expect(again.status).toBe('started');
    expect(h.sent.at(-1)?.[1]).toBe('Write the parser tests');
  });

  it('needs you posts one notice, and a later wait posts again', async () => {
    const h = setup();
    await h.svc.delegate(task());
    const titles = () => h.posted.filter((m) => m.parts.some((p) => p.type === 'notice' && p.title === LEAD.needsYouTitle));
    h.svc.statusChanged('child1', 'needs_you');
    h.svc.statusChanged('child1', 'needs_you');
    expect(titles()).toHaveLength(1);
    expect(titles()[0]?.parts[0]).toMatchObject({ type: 'notice', tone: 'warning', linkSessionId: 'child1' });
    h.svc.statusChanged('child1', 'working');
    h.svc.statusChanged('child1', 'needs_you');
    expect(titles()).toHaveLength(2);
  });

  it('says what a worker is doing, and which agents can start workers themselves', async () => {
    const h = setup();
    await h.svc.delegate(task());
    h.mk('child1', { ...h.sessions.get('child1')!, status: 'working', activity: { step: 'Reading src/a.ts', since: 1 } });
    expect(h.svc.board('main').rows[0]?.doing).toBe('Reading src/a.ts');
    const folder = setup({ work: { leadFolder: () => '/proj', seal: async () => null, bringIn: async () => ({ ok: false, message: 'no' }) as never, inProjectFolder: (id) => id === 'child1' } });
    await folder.svc.delegate(task());
    folder.mk('child1', { ...folder.sessions.get('child1')!, status: 'working', activity: { step: 'Reading src/a.ts', since: 1 } });
    expect(folder.svc.board('main').rows[0]?.doing).toBe(WORKTREE_TASK.copy.inProjectFolder);
    h.mk('main', { ...h.sessions.get('main')!, kind: 'codex' });
    expect(h.svc.board('main')).toMatchObject({ via: 'hand', cannot: LEAD.cannotCodex });
    h.mk('main', { ...h.sessions.get('main')!, kind: 'claude' });
    expect(h.svc.board('main')).toMatchObject({ via: 'tools', cannot: null });
    expect(h.svc.board('missing')).toMatchObject({ via: 'tools', cannot: null });
    const agy = setup({ antigravity: () => true });
    expect(agy.svc.board('main')).toMatchObject({ via: 'hand', cannot: LEAD.cannotAntigravity });
  });
});

describe('IDX-1587 finish: a worker\'s work item (the started hook)', () => {
  it('tells the host the moment the worker\'s chat exists: its chat, project, the task and the item it was asked to join', async () => {
    const seen: Array<{ mainId: string; sessionId: string; projectId: string; task: string; itemId: string | null }> = [];
    const { svc } = setup({ started: (e) => { seen.push({ mainId: e.mainId, sessionId: e.sessionId, projectId: e.projectId, task: e.task, itemId: e.itemId }); } });
    await svc.delegate(task());
    await svc.delegate(task({ task: 'Second', itemId: 'item-9' }));
    expect(seen).toEqual([
      { mainId: 'main', sessionId: 'child1', projectId: 'p1', task: 'Write the parser tests', itemId: null },
      { mainId: 'main', sessionId: 'child2', projectId: 'p1', task: 'Second', itemId: 'item-9' },
    ]);
  });

  it('a queued worker is told when it starts, with the item asked for at the time', async () => {
    const seen: string[] = [];
    const { svc, finish } = setup({ cap: 1, started: (e) => { seen.push(`${e.sessionId}:${e.itemId}`); } });
    await svc.delegate(task({ itemId: 'a' }));
    const queued = await svc.delegate(task({ task: 'Waits', itemId: 'b' }));
    expect(queued.status).toBe('queued');
    expect(seen).toEqual(['child1:a']);
    finish('child1', 'done');
    await svc.pump();
    expect(seen).toEqual(['child1:a', 'child2:b']);
  });

  it('a rerun joins the same item; a hook that throws never stops the start', async () => {
    const seen: Array<string | null> = [];
    const { svc, sent } = setup({ started: (e) => { seen.push(e.itemId); throw new Error('boom'); } });
    const first = await svc.delegate(task({ itemId: 'a' }));
    expect(sent).toHaveLength(1);
    const childId = (first as { row: { workerId?: string; childId?: string } }).row.childId ?? (first as { row: { workerId?: string } }).row.workerId!;
    await svc.rerun(childId);
    expect(seen).toEqual(['a', 'a']);
    expect(sent).toHaveLength(2);
  });
});
