import { CLI_BRIDGE, FILES, FILE_ERRORS } from '@idx/protocol/config';
import { OPEN_CHAT_ASK } from '@idx/protocol/config';
import { LEAD, isLeadGate } from '@idx/protocol/config-lead';
import { CONTROL_COPY, CONTROL_GROUPS, CONTROL_LIMITS as L, CONTROL_SETTINGS, ORCH_MCP, PERSON_ONLY, PROJECT_MEMORY, SCOPED_COPY, type ControlGroup } from '@idx/protocol/config-control';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';
import { PROJECT_CONTEXT } from '@idx/protocol/config-project-context';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { methods, type LabRow, type Message, type WorkRow, type MethodName, type OrchBringIn, type OrchRow, type Permission, type Project, type Session } from '@idx/protocol/schemas';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CliBridge, type HostRpc } from '../src/cli-bridge/cli-bridge-service.js';
import { AsksService } from '../src/work/asks-service.js';
import { cliBridgeCommand, idxServerSpec, shellPath } from '../src/cli-bridge/command.js';
import { HIDDEN } from '../src/cli-bridge/guard.js';
import { CallerIdentity, McpAudit, MemoryItems } from '../src/cli-bridge/orchestrate.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { openDatabase } from '../src/db/database.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { ProjectMemory } from '../src/search/project-memory.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

const SECRET = 'sk-ant-api03-SECRETSECRETSECRET1234567890';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
type R = Awaited<ReturnType<CliBridge['call']>>;

/** A small stand-in for the app: the methods the tools call, with the real params and result schemas checked on every call. */
class FakeApp {
  calls: Array<{ method: string; params: unknown }> = [];
  projects: Project[] = [
    { id: P1, name: 'Alpha project', path: '/work/alpha', kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: true, pinRank: 1, archived: false },
    { id: P2, name: 'Beta project', path: '/work/beta', kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false },
  ];
  sessions: Session[] = [
    this.chat({ id: 's1', projectId: P1, title: 'Fix the login bug', status: 'needs_you', lastEventAt: 30 }),
    this.chat({ id: 's2', projectId: P1, title: 'Other', status: 'working', lastEventAt: 20 }),
    this.chat({ id: 's3', projectId: P2, title: 'Idle one', status: 'idle', lastEventAt: 10, model: 'm-small', permissionMode: 'ask' }),
  ];
  attention: Array<{ sessionId: string; projectId: string; kind: 'permission' | 'error'; since: number }> = [{ sessionId: 's1', projectId: P1, kind: 'permission', since: 5 }];
  pending: Permission[] = [{ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: `curl -H "Authorization: Bearer ${SECRET}" x` }, ts: 4, title: 'Run a command', risk: { level: 'caution', reason: 'network' } }];
  alerts = { enabled: true, kinds: { approval: true, finished: false, failed: true, stopped: true, supervisor: true } as Record<string, boolean> };
  nextId = 100;
  snoozes: Array<{ sessionId: string; projectId: string; wakeAt: number | null; since: number }> = [];
  msgs: Record<string, Message[]> = {};
  fail: Partial<Record<string, Error>> = {};
  fsTree: Record<string, Array<Record<string, unknown>>> = {
    '': [{ name: 'src', path: 'src', kind: 'dir', size: 0, mtimeMs: 5 }, { name: 'README.md', path: 'README.md', kind: 'file', size: 40, mtimeMs: 6 }, { name: 'dist', path: 'dist', kind: 'dir', size: 0, ignored: true }, { name: 'out.png', path: 'out.png', kind: 'file', size: 9 }, { name: 'link', path: 'link', kind: 'file', size: 0, link: { target: '/etc/hosts', outside: true, broken: false } }],
    src: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file', size: 10, mtimeMs: 7 }],
  };
  fsFiles: Record<string, Record<string, unknown>> = {
    'README.md': { path: 'README.md', size: 40, kind: 'text', encoding: 'utf8', content: `# Hi\nline two\nkey ${SECRET} oops\nlast` },
    'big.txt': { path: 'big.txt', size: 9_000_000, kind: 'text', encoding: 'utf8', content: 'x'.repeat(30_000), charset: 'utf16le', shownBytes: 524_288 },
    'out.png': { path: 'out.png', size: 9, kind: 'binary' },
  };
  /** IDX-1587: a tiny work list (the real service is tested in work-list.test.ts; this checks what the TOOLS ask of it). */
  works: WorkRow[] = [];
  private work(id: string): WorkRow {
    const w = this.works.find((x) => x.id === id);
    if (!w) throw new RpcError(RpcErrorCode.NotFound, 'That item is not in the work list.');
    return w;
  }
  /** IDX-1591: the real asks service over the test database (set by the tests that use it). */
  asksSvc: AsksService | undefined;
  /** IDX-1587 (hand-off): the model list the app holds per account, and the person's default mode for new chats. */
  models: Record<string, Array<Record<string, unknown>>> = {};
  leads: Record<string, string> = {};
  defaultMode: string | null = null;
  confirmedBypass: Record<string, boolean> = {};
  /** Accounts listed before 'personal' (a test that needs several accounts of one agent). */
  firstProfiles: Array<Record<string, unknown>> = [];

  chat(o: Partial<Session> & Pick<Session, 'id' | 'projectId' | 'title' | 'status'>): Session {
    return { profileId: 'personal', kind: 'claude', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...o };
  }
  private s(id: string): Session {
    const x = this.sessions.find((y) => y.id === id);
    if (!x) throw new RpcError(RpcErrorCode.NotFound, `Session not found: ${id}`);
    return x;
  }
  /** IDX-1604: two things running, one per project, and one flagged. */
  running = true;
  stops: string[] = [];
  private runList(): unknown {
    const base = { sessionId: 's2', startedBy: { chatId: 's2', chatName: 'Other', leadId: null, leadName: null, leadRole: null }, startedAt: 1, lastActivityAt: 2, activityObserved: true, tokens: 5, parent: 'alive', alive: 'proven', pid: null, turn: false, canStop: true, canClear: false };
    const items = [
      { ...base, id: 'task:a', kind: 'helper', name: 'Explore SECRET-NAME', projectId: P1, project: 'Alpha project', flags: [{ rule: 'long', text: 'Running for 7 h', since: 3 }] },
      { ...base, id: 'task:b', kind: 'detached', name: 'npm run dev', sessionId: 's3', projectId: P2, project: 'Beta project', flags: [] },
    ];
    return { enabled: this.running, checkedAt: 9, items: this.running ? items : [], counts: { total: 2, flagged: 1, long: 1, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 1 }, truncated: false, limits: { longHours: 6, silentMinutes: 30, tokenThousands: 5000 } };
  }
  private answer(m: string, p: Record<string, unknown>): unknown {
    switch (m) {
      case 'project.list': return this.projects.filter((x) => p.includeArchived === true || !x.archived);
      case 'session.list': return this.sessions.filter((x) => (p.includeArchived === true || !x.archived) && (!p.projectId || x.projectId === p.projectId));
      case 'attention.list': return this.attention;
      case 'attention.dismiss': this.attention = this.attention.filter((a) => a.sessionId !== p.sessionId); return { ok: true };
      case 'session.messages': this.s(p.id as string); return { messages: this.msgs[p.id as string] ?? [], pendingPermissions: this.pending.filter((x) => x.sessionId === p.id) };
      case 'session.result': return null;
      case 'processes.list': return { processes: [{ pid: 42, kind: 'claude', sessionId: 's2', title: 'Other', projectName: 'Alpha project', rssBytes: 104_857_600, processCount: 2, startedAt: 1, busy: 'working' }], terminals: { count: 1, rssBytes: 1 }, totalRssBytes: 2, idleStopMinutes: 30, maxLive: 8, budget: { automatic: true, pressure: 'normal', totalBytes: 1, availableBytes: 1, perChatBytes: 1, maxBytes: 1 } };
      case 'running.list': return this.runList();
      case 'running.resources': return { at: 1, rows: [{ id: 'task:b', pid: 9001, cpuPct: 0.5, rssBytes: 20 * 1024 * 1024, ports: [8000] }] };
      case 'running.stop': this.stops.push(p.id as string); return { stopped: p.id !== 'task:gone' };
      case 'restart.cutOff': return { at: 1000, items: [{ sessionId: 's2', was: 'working', outcome: 'held', held: 'off', tasks: [{ name: 'Explore tests', kind: 'helper' }] }, { sessionId: 's3', was: 'waiting', outcome: 'asking' }] };
      case 'bgAgents.list': return { enabled: false, state: 'off', agents: [], dropped: 0, claudePath: null, readAt: null };
      case 'bgAgents.stop': return { enabled: true, state: 'ok', agents: [], dropped: 0, claudePath: null, readAt: 1, stopped: p.id === 'ag1' ? 'stopped' : 'not-listed' };
      case 'phone.status': return { enabled: true, lan: false, port: 7777, listening: 'loopback', lanUrls: [], tailscale: { installed: false, running: false, serveCommand: '' }, devices: [{ id: 'ph1', name: 'Phone', pairedAt: 1, connected: 0 }] };
      case 'phone.alerts.get': return { deviceId: p.deviceId, publicKey: 'pk', subscribed: true, channels: ['webpush'], enabled: this.alerts.enabled, kinds: this.alerts.kinds, custom: false };
      case 'phone.alerts.set': {
        if (p.enabled !== undefined) this.alerts.enabled = p.enabled as boolean;
        if (p.kinds) this.alerts.kinds = { ...this.alerts.kinds, ...(p.kinds as Record<string, boolean>) };
        return this.answer('phone.alerts.get', p);
      }
      case 'profile.list': return [...this.firstProfiles, { id: 'personal', label: 'Personal', provider: 'claude', env: { ANTHROPIC_API_KEY: SECRET }, kind: 'claude-subscription', metered: false }];
      case 'account.models': return { models: this.models[p.id as string] ?? [], source: (this.models[p.id as string] ?? []).length > 0 ? 'cli' : 'none' };
      case 'safety.get': return { trustByProject: {}, bypassConfirmed: this.confirmedBypass, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: this.defaultMode, imported: true };
      case 'session.setChatOptions': { const x = this.s(p.id as string); x.chatOptions = { ...(x.chatOptions ?? {}), ...(p.effort === null ? {} : { effort: p.effort as 'low' }) }; if (p.effort === null) delete x.chatOptions.effort; return x; }
      case 'master.get': return { sessionId: this.leads[p.projectId as string] ?? null };
      case 'master.ensure': {
        const x = this.chat({ id: `c${this.nextId++}`, projectId: p.projectId as string, title: 'Team Lead', status: 'idle', role: 'master' });
        this.sessions.push(x); this.leads[p.projectId as string] = x.id;
        return { sessionId: x.id, created: true, session: x };
      }
      case 'account.lastStatus': return [{ id: 'personal', state: 'signed-in', checkedAt: 9 }];
      case 'account.usage': return [{ accountId: 'personal', windows: [{ id: 'seven_day', percent: 40 }], updatedAt: 1 }];
      case 'session.create': {
        const x = this.chat({ id: `c${this.nextId++}`, projectId: p.projectId as string, title: (p.title as string | undefined) ?? 'New chat', status: 'idle', kind: p.kind as 'claude', ...(p.model ? { model: p.model as string } : {}), ...(p.chatOptions ? { chatOptions: p.chatOptions as { effort: 'low' } } : {}), ...(p.permissionMode ? { permissionMode: p.permissionMode as 'ask' } : {}) });
        this.sessions.push(x);
        return x;
      }
      case 'session.send': this.s(p.id as string); return { messageId: `m${this.nextId++}` };
      case 'session.interrupt': this.s(p.id as string).status = 'idle'; return { ok: true };
      case 'session.archive': { const x = this.s(p.id as string); x.archived = true; return x; }
      case 'session.unarchive': { const x = this.s(p.id as string); x.archived = false; return x; }
      case 'session.rename': { const x = this.s(p.id as string); x.title = p.title as string; return x; }
      case 'session.setModel': { const x = this.s(p.id as string); x.model = p.model as string; return x; }
      case 'session.setMode': { const x = this.s(p.id as string); x.permissionMode = p.mode as 'ask'; return x; }
      case 'processes.stop': return { stopped: true };
      case 'session.answerPermission': {
        const perm = this.pending.find((x) => x.id === p.permissionId)!;
        perm.resolvedAs = p.decision as 'allow';
        return perm;
      }
      case 'work.list': return this.works.filter((w) => p.includeDone === true || !w.closed);
      case 'work.counts': return { open: this.works.filter((w) => !w.closed).length, needsYou: this.works.filter((w) => w.state === 'needs_you').length, done: this.works.filter((w) => w.closed).length };
      case 'work.get': return this.work(p.id as string);
      case 'work.find': return this.works.filter((w) => w.title.includes(p.query as string)).map((w) => ({ ...w, id: w.id, kind: 'item' as const, matchedOn: 'title' as const, excerpt: 'old text', excerptAt: 5, excerptSessionId: 's3', excerptMessageId: 'm9', matches: [] }));
      case 'work.create': {
        const owner = p.ownerChatId ? this.s(p.ownerChatId as string) : undefined;
        if (owner && this.works.some((w) => !w.closed && w.owner?.sessionId === owner.id)) throw new RpcError(RpcErrorCode.Conflict, MASTER_CHAT.copy.ownerHasItem);
        const w: WorkRow = {
          id: `w${this.nextId++}`, title: p.title as string, projectId: (p.projectId as string | undefined) ?? owner?.projectId ?? null, state: 'open', closed: false,
          priority: (p.priority as 'high' | undefined) ?? 'normal', priorityBy: p.priority ? (p.by as 'master') : 'person', ticket: (p.ticket as string | undefined) ?? null, group: (p.group as string | undefined) ?? null, onList: true, running: { helpers: 0, jobs: 0 }, newReply: false,
          createdAt: 1, updatedAt: 1, closedAt: null, createdBy: (p.by as 'master') ?? 'person',
          owner: owner ? { sessionId: owner.id, missing: false, title: owner.title, kind: owner.kind, model: owner.model ?? null } : null,
          chats: owner ? [{ sessionId: owner.id, role: 'owner', addedAt: 1, missing: false, title: owner.title, state: 'idle' }] : [], lastActivityAt: null, did: null, needs: null,
        };
        this.works.push(w);
        return w;
      }
      case 'work.update': {
        const w = this.work(p.id as string);
        if (p.title !== undefined) w.title = p.title as string;
        if (p.ticket !== undefined) w.ticket = p.ticket as string | null;
        if (p.group !== undefined) w.group = p.group as string | null;
        if (p.priority !== undefined) { w.priority = p.priority as 'high'; w.priorityBy = p.by as 'master'; }
        if (p.closed !== undefined) { w.closed = p.closed as boolean; w.state = w.closed ? 'done' : 'open'; }
        return w;
      }
      case 'work.link': { const w = this.work(p.id as string); const x = this.s(p.sessionId as string); w.chats.push({ sessionId: x.id, role: 'helper', addedAt: 1, missing: false, title: x.title, state: 'idle' }); return w; }
      case 'work.unlink': { const w = this.work(p.id as string); w.chats = w.chats.filter((c) => c.sessionId !== p.sessionId); return w; }
      case 'asks.list': return this.asksSvc!.list(p as never);
      case 'asks.note': return this.asksSvc!.note(p as never);
      case 'asks.update': return this.asksSvc!.update(p as never);
      case 'asks.restore': return this.asksSvc!.restore(p as never);
      case 'decisions.list': return this.asksSvc!.decisionsList(p as never);
      case 'decisions.note': return this.asksSvc!.decisionNote(p as never);
      case 'decisions.remove': return this.asksSvc!.decisionRemove(p.id as string);
      case 'session.setPinned': { const x = this.s(p.id as string); x.pinned = p.pinned as boolean; return x; }
      case 'snooze.list': return this.snoozes;
      case 'snooze.set': { this.snoozes = [...this.snoozes.filter((z0) => z0.sessionId !== p.sessionId), { sessionId: p.sessionId as string, projectId: this.s(p.sessionId as string).projectId, wakeAt: p.wakeAt as number | null, since: 1 }]; return this.snoozes; }
      case 'snooze.wake': this.snoozes = this.snoozes.filter((z0) => z0.sessionId !== p.sessionId); return { ok: true };
      case 'project.setPinned': { const x = this.projects.find((y) => y.id === p.id)!; x.pinned = p.pinned as boolean; if (x.pinned) x.pinRank = Math.max(0, ...this.projects.map((y) => y.pinRank ?? 0)) + 1; else delete x.pinRank; return x; }
      case 'project.reorderPinned': { (p.ids as string[]).forEach((id, i) => { this.projects.find((y) => y.id === id)!.pinRank = i + 1; }); return this.projects.filter((y) => y.pinned).sort((a, b) => (a.pinRank ?? 0) - (b.pinRank ?? 0)); }
      case 'project.rename': { const x = this.projects.find((y) => y.id === p.id)!; x.name = p.name as string; return x; }
      // Ticket 1789: the Files panel's own methods, over a tiny in-memory tree.
      case 'files.tree': {
        if (p.root !== '/work/alpha') throw new RpcError(RpcErrorCode.InvalidParams, 'Not a project root');
        const entries = this.fsTree[(p.dir as string) ?? ''];
        if (!entries) throw new RpcError(RpcErrorCode.InvalidParams, 'gone', { fileError: 'not-found' });
        return { root: p.root, dir: p.dir, entries, truncated: false };
      }
      case 'files.read': {
        const f = this.fsFiles[p.path as string];
        if (!f) throw new RpcError(RpcErrorCode.InvalidParams, 'gone', { fileError: 'not-found' });
        return f;
      }
      default: throw new Error(`fake app has no ${m}`);
    }
  }
  rpc(settings: SettingsService): HostRpc {
    return (async (method: MethodName, params: unknown) => {
      const spec = methods[method];
      const parsed = spec.params.parse(params ?? {}) as Record<string, unknown>;
      this.calls.push({ method, params: parsed });
      if (this.fail[method]) throw this.fail[method];
      if (method === 'settings.set') return settings.set(parsed);
      if (method === 'settings.reset') return settings.reset(parsed.keys as never);
      return spec.result.parse(this.answer(method, parsed));
    }) as HostRpc;
  }
  acting(): string[] { return this.calls.map((c) => c.method).filter((m) => !/\.(list|get|messages|result|status|lastStatus|usage)$/.test(m)); }
}

interface Rig { bridge: CliBridge; settings: SettingsService; env: TestEnv; lab: { on: boolean }; app: FakeApp; revealed: unknown[]; revealAnswers: Array<'noticed'>; folded: Array<{ open: boolean; projectIds?: string[] | undefined }>; attached: Array<{ projectId: string; sessionId: string; paths: string[] }>; spend: { v: { dayUsd: number; monthUsd: number } | null } }
function rig(env: TestEnv): Rig {
  const settings = new SettingsService(env.deps);
  const lab = { on: true };
  const app = new FakeApp();
  const revealed: unknown[] = [];
  const revealAnswers: Array<'noticed'> = [];
  const folded: Array<{ open: boolean; projectIds?: string[] | undefined }> = [];
  const attached: Array<{ projectId: string; sessionId: string; paths: string[] }> = [];
  const spend: Rig['spend'] = { v: { dayUsd: 1.5, monthUsd: 20 } };
  const labRows = (): LabRow[] => [
    { id: 'a', name: 'Alpha', what: '', writes: '', since: '0.1.0', ships: 'on', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null },
    { id: 'b', name: 'Beta', what: '', writes: '', since: '0.1.0', ships: 'off', limited: { kind: 'projects' }, state: 'off', projects: [], cap: null },
  ];
  const bridge = new CliBridge({
    db: env.deps.db, now: env.deps.now, log: (m, e) => { if (process.env.BRIDGE_DEBUG) console.error(m, e); }, allowed: () => lab.on, labs: () => ({ features: labRows() }), settings,
    projects: { list: () => app.projects.map((p) => ({ id: p.id, name: p.name })) },
    sessions: { list: () => app.sessions.map((s) => ({ id: s.id, projectId: s.projectId, title: s.title, status: s.status, kind: s.kind })) },
    attention: { list: () => app.attention },
    spend: () => spend.v, version: '9.9.9', command: () => cliBridgeCommand({ dataDir: '/data', execPath: '/App/IDX', binPath: '/App/mcp/bin.js', embedded: true }),
    rpc: app.rpc(settings), reveal: (p) => { revealed.push(p); const a = revealAnswers.shift(); return a ? Promise.resolve(a) : undefined; }, foldProjects: (p) => { folded.push(p); }, attachToBox: (p) => { attached.push(p); },
    sleep: async (ms) => { env.tick(ms); },
  });
  return { bridge, settings, env, lab, app, revealed, revealAnswers, folded, attached, spend };
}
const ok = async (p: Promise<R>): Promise<Record<string, unknown>> => { const r = await p; expect(r.ok, JSON.stringify(r)).toBe(true); return (r as { data: Record<string, unknown> }).data; };
const err = async (p: Promise<R>, code?: string): Promise<string> => {
  const r = await p;
  expect(r.ok, JSON.stringify(r)).toBe(false);
  if (code) expect((r as { code?: string }).code, JSON.stringify(r)).toBe(code);
  return (r as { error: string }).error;
};
const on = (r: Rig, ...groups: ControlGroup[]): void => { r.settings.set(Object.fromEntries(groups.map((g) => [CONTROL_GROUPS[g].setting, true]))); };
/** The smallest valid arguments for every tool, so loops can call each one. */
const VALID: Record<string, Record<string, unknown>> = {
  idx_settings_get: { key: 'composerVim' }, idx_chat_status: { chatId: 's3' }, idx_chat_wait: { chatId: 's3' }, idx_settings_set: { key: 'composerVim', value: true },
  idx_settings_reset: { key: 'composerVim' }, idx_alerts_set: { deviceId: 'ph1', enabled: false }, idx_undo: { changeId: 'nope' },
  idx_memory_propose: { scope: 'user', text: 'Prefers dark theme' }, idx_worker_start: { cli: 'claude', task: 'Write ok' }, idx_worker_stop: { workerId: 'w1' }, idx_worker_bring_in: { workerId: 'w1' }, idx_worker_note: { workerId: 'w1', text: 'look left' }, idx_worker_review: { chatId: 's3' },
  idx_chat_open: { chatId: 's3' }, idx_chat_attach: { chatId: 's3', attachments: ['u1:p0'] }, idx_chat_create: { projectId: P1, cli: 'claude' }, idx_chat_send: { chatId: 's3', text: 'hi' }, idx_chat_interrupt: { chatId: 's2' },
  idx_chat_archive: { chatId: 's3' }, idx_chat_dismiss_error: { chatId: 's3' }, idx_chat_rename: { chatId: 's3', title: 'New name' }, idx_chat_set: { chatId: 's3', model: 'm-large' },
  idx_job_stop: { chatId: 's2' }, idx_running_stop: { jobId: 'task:b' }, idx_approval_answer: { chatId: 's1', approvalId: 'perm1', decision: 'deny' },
  idx_chat_pin: { chatId: 's3', pinned: true }, idx_chat_put_away: { chatId: 's3' }, idx_chat_bring_back: { chatId: 's3' }, idx_chat_move: { chatId: 's3', sectionId: null },
  idx_project_pin: { projectId: P2, pinned: true }, idx_project_order: { projectIds: [P1] }, idx_project_rename: { projectId: P2, name: 'Beta renamed' }, idx_project_colour: { projectId: P2, colour: 3 }, idx_sidebar_fold: { id: 'chats', open: false }, idx_sidebar_projects_fold: { open: false },
  idx_browser: { op: 'read' },
  idx_files_list: { path: 'src' }, idx_file_read: { path: 'README.md' }, idx_file_reveal: { path: 'src/a.ts' },
  idx_team_lead: { projectId: P1 }, idx_work_add: { title: 'Ship the thing' }, idx_work_update: { id: 'w1', priority: 'high' }, idx_work_find: { query: 'Ship' },
  idx_ask_note: { text: 'Ship it' }, idx_ask_update: { id: 'a1', state: 'dropped' }, idx_decision_note: { text: 'Never on Fridays', who: 'person_said' },
};
const args = (name: string): Record<string, unknown> => VALID[name] ?? {};

describe('IDX-932 CLI control surface (host side)', () => {
  let env: TestEnv; let r: Rig;
  beforeEach(() => { env = makeTestEnv(); r = rig(env); });
  afterEach(() => env.cleanup());

  describe('reads', () => {
    it('idx_about: version, the switches with their words, only Labs features that are on, every tool name, the limits', async () => {
      const d = await ok(r.bridge.call('idx_about', {}));
      expect(d).toMatchObject({ version: '9.9.9', hostStatus: 'running', features: ['Alpha'], cliAccess: { readTools: true, writeSettings: true, chatTitles: true } });
      expect(d.tools).toEqual(CONTROL_TOOLS.map((t) => t.name));
      expect(Object.keys(d.switches as object)).toEqual(Object.keys(CONTROL_GROUPS));
      expect((d.switches as Record<string, { on: boolean }>).dangerous?.on).toBe(false);
    });

    it('idx_status: counts, the chats that need you, spend; titles only with "Chat titles and text"', async () => {
      r.settings.set({ mcpReadChats: false });
      const d = await ok(r.bridge.call('idx_status', {}));
      expect(d).toMatchObject({ projects: 2, chats: 3, working: 1, needYou: 1, usage: { todayUsd: 1.5, monthUsd: 20 } });
      expect(d.needYouList).toEqual([{ kind: 'permission', project: 'Alpha project', since: 5, chatId: 's1' }]);
      on(r, 'chatText');
      expect((await ok(r.bridge.call('idx_status', {}))).needYouList).toEqual([{ kind: 'permission', project: 'Alpha project', since: 5, chatId: 's1', title: 'Fix the login bug' }]);
    });

    it('idx_settings_list: every setting a CLI may see (never the CLI switches or bookkeeping), with value, default, access, schema and help', async () => {
      const list = (await ok(r.bridge.call('idx_settings_list', {}))).settings as Array<Record<string, unknown>>;
      const keys = list.map((x) => x.key);
      expect(keys).toEqual(Object.entries(CONTROL_SETTINGS).filter(([, x]) => x.access !== 'hidden').map(([k]) => k));
      for (const hidden of ['mcpReadTools', 'mcpWriteSettings', 'mcpReadChats', 'mcpControlChats', 'mcpDangerous', 'claudeChrome', 'intelFiles', 'autonomousOffer', 'approvalBypassOffered', 'shellModeExplained']) expect(keys).not.toContain(hidden);
      for (const x of list) {
        expect(typeof x.help, String(x.key)).toBe('string');
        expect(x.help).not.toBe('');
        expect(x.schema, String(x.key)).toBeTypeOf('object');
      }
      expect(list.find((x) => x.key === 'claudePath')?.access).toBe(PERSON_ONLY.access);
      expect(list.find((x) => x.key === 'composerVim')).toMatchObject({ value: false, default: false, isDefault: true, access: 'change', schema: { type: 'boolean' } });
    });

    it('idx_settings_get: value, default, limits from the setting\'s own schema; a hidden or unknown key is refused', async () => {
      r.settings.set({ chatIdleStopMinutes: 30 });
      const one = await ok(r.bridge.call('idx_settings_get', { key: 'chatIdleStopMinutes' }));
      expect(one).toMatchObject({ key: 'chatIdleStopMinutes', value: 30, default: -1, isDefault: false, schema: { type: 'integer', minimum: -1 } });
      expect(await err(r.bridge.call('idx_settings_get', { key: 'mcpDangerous' }), 'not_allowed')).toContain('not a setting an agent may use');
      expect(await err(r.bridge.call('idx_settings_get', { key: 'nope' }), 'not_allowed')).toContain('not a setting an agent may use');
    });

    it('idx_projects_list and idx_chats_list: counts in the shared vocabulary, newest first, filters, limit and truncation', async () => {
      const p = await ok(r.bridge.call('idx_projects_list', {}));
      expect(p.projects).toEqual([
        expect.objectContaining({ id: P1, name: 'Alpha project', chats: 2, working: 1, needYou: 1, pinned: true }),
        expect.objectContaining({ id: P2, chats: 1, working: 0, needYou: 0 }),
      ]);
      r.settings.set({ mcpReadChats: false });
      const c = await ok(r.bridge.call('idx_chats_list', {}));
      expect((c.chats as Array<Record<string, unknown>>).map((x) => [x.id, x.state, x.needs])).toEqual([['s1', 'needs_you', 'approve'], ['s2', 'working', undefined], ['s3', 'idle', undefined]]);
      expect((c.chats as Array<Record<string, unknown>>).every((x) => x.title === undefined)).toBe(true);
      expect(((await ok(r.bridge.call('idx_chats_list', { state: 'working' }))).chats as unknown[]).length).toBe(1);
      expect(((await ok(r.bridge.call('idx_chats_list', { projectId: P2 }))).chats as Array<{ id: string }>).map((x) => x.id)).toEqual(['s3']);
      const one = await ok(r.bridge.call('idx_chats_list', { limit: 1 }));
      expect(one).toMatchObject({ total: 3, truncated: true });
      on(r, 'chatText');
      expect(((await ok(r.bridge.call('idx_chats_list', {}))).chats as Array<{ title?: string }>)[0]?.title).toBe('Fix the login bug');
    });

    it('IDX-1497 idx_chats_list and idx_chat_status: every chat carries a Markdown link that opens it; the title is its text only with "Chat titles and text"', async () => {
      r.settings.set({ mcpReadChats: false });
      const off = (await ok(r.bridge.call('idx_chats_list', {}))).chats as Array<{ id: string; link?: string }>;
      expect(off.map((x) => x.link)).toEqual(['[Open chat](idx://chat/s1)', '[Open chat](idx://chat/s2)', '[Open chat](idx://chat/s3)']);
      on(r, 'chatText');
      const shown = (await ok(r.bridge.call('idx_chats_list', {}))).chats as Array<{ id: string; link?: string }>;
      expect(shown[0]?.link).toBe('[Fix the login bug](idx://chat/s1)');
      expect((await ok(r.bridge.call('idx_chat_status', { chatId: 's1' }))).link).toBe('[Fix the login bug](idx://chat/s1)');
    });

    it('idx_chat_status: approvals waiting, last error; unknown chat is not_found', async () => {
      const d = await ok(r.bridge.call('idx_chat_status', { chatId: 's1' }));
      expect(d).toMatchObject({ id: 's1', state: 'needs_you', needs: 'approve', approvalsWaiting: 1, questionsWaiting: 0, lastError: null });
      expect(await err(r.bridge.call('idx_chat_status', { chatId: 'zz' }), 'not_found')).toContain('No chat');
    });

    it('idx_chat_wait: returns as soon as the chat is not working, else after the timeout, and never stops it', async () => {
      expect(await ok(r.bridge.call('idx_chat_wait', { chatId: 's3' }))).toMatchObject({ state: 'idle', timedOut: false, waitedMs: 0 });
      const timed = await ok(r.bridge.call('idx_chat_wait', { chatId: 's2', timeoutSec: 3 }));
      expect(timed).toMatchObject({ state: 'working', timedOut: true });
      expect(timed.waitedMs).toBeGreaterThanOrEqual(3000);
      expect(r.app.acting()).toEqual([]);
    });

    it('idx_jobs_list, idx_accounts_list, idx_alerts_get: plain facts, never keys or environment values', async () => {
      const j = await ok(r.bridge.call('idx_jobs_list', {}));
      expect(j.programs).toEqual([expect.objectContaining({ pid: 42, cli: 'claude', chatId: 's2', memoryMb: 100, keepsRunningBecause: 'working' })]);
      expect(j.backgroundAgents).toBeNull();
      const a = await ok(r.bridge.call('idx_accounts_list', {}));
      expect(a.accounts).toEqual([expect.objectContaining({ id: 'personal', label: 'Personal', cli: 'claude', billedPerToken: false, signedIn: 'signed-in', usage: [{ window: 'seven_day', percent: 40, percentLeft: 60, resetsAt: null, status: null }] })]);
      expect(JSON.stringify(a)).not.toContain('ANTHROPIC_API_KEY');
      expect(JSON.stringify(a)).not.toContain('SECRET');
      expect(await ok(r.bridge.call('idx_alerts_get', {}))).toMatchObject({ mac: { notifyAttention: true, notifySound: true, notifyFinished: true }, phones: [{ deviceId: 'ph1', enabled: true }] });
    });

    it('idx_approvals_list: what is waiting; what it asks only with "Chat titles and text", and secrets in it are masked', async () => {
      r.settings.set({ mcpReadChats: false });
      const bare = await ok(r.bridge.call('idx_approvals_list', {}));
      expect(bare.approvals).toEqual([{ chatId: 's1', approvalId: 'perm1', kind: 'approval', tool: 'Bash', since: 4, risk: 'caution' }]);
      on(r, 'chatText');
      const full = await ok(r.bridge.call('idx_approvals_list', {}));
      expect((full.approvals as Array<Record<string, unknown>>)[0]).toMatchObject({ title: 'Run a command', command: 'curl -H "Authorization: Bearer ••••" x' }); // only the secret is hidden (IDX-1909)
      expect(JSON.stringify(full)).not.toContain('SECRETSECRET');
    });
  });

  describe('settings', () => {
    it('set: needs "Change settings"; returns old/new and a change id; same value changes nothing; Undo puts it back', async () => {
      r.settings.set({ mcpWriteSettings: false });
      expect(await err(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: false }), 'switch_off')).toContain(CONTROL_GROUPS.settings.label);
      expect(r.settings.get().tidyEmptyChats).toBe(true);
      on(r, 'settings');
      const d = await ok(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: false }));
      expect(d).toMatchObject({ key: 'tidyEmptyChats', old: true, new: false, changed: true });
      expect(r.settings.get().tidyEmptyChats).toBe(false);
      expect(await ok(r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: false }))).toMatchObject({ changed: false });
      const log = r.bridge.state().changes;
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ key: 'tidyEmptyChats', from: true, to: false, id: d.changeId, group: 'settings' });
      expect(await ok(r.bridge.call('idx_undo', { changeId: String(d.changeId) }))).toMatchObject({ undone: true });
      expect(r.settings.get().tidyEmptyChats).toBe(true);
      expect(await err(r.bridge.call('idx_undo', { changeId: String(d.changeId) }), 'conflict')).toBeTruthy();
    });

    it('reset: back to the default, logged, undoable; a setting already at its default changes nothing', async () => {
      on(r, 'settings');
      expect(await ok(r.bridge.call('idx_settings_reset', { key: 'keepAwake' }))).toMatchObject({ changed: false });
      await ok(r.bridge.call('idx_settings_set', { key: 'keepAwake', value: 'never' }));
      const d = await ok(r.bridge.call('idx_settings_reset', { key: 'keepAwake' }));
      expect(d).toMatchObject({ key: 'keepAwake', old: 'never', new: 'ac', default: 'ac', changed: true });
      expect(r.settings.get().keepAwake).toBeUndefined();
      await r.bridge.undo(String(d.changeId));
      expect(r.settings.get().keepAwake).toBe('never');
    });

    it('a setting that could act for the person needs "Act for me" too; hidden ones are never reachable', async () => {
      on(r, 'settings');
      expect(await err(r.bridge.call('idx_settings_set', { key: 'agentsControlMacApps', value: true }), 'switch_off')).toContain(CONTROL_GROUPS.dangerous.label);
      expect(await err(r.bridge.call('idx_settings_set', { key: 'claudePath', value: '/bin/sh' }), 'switch_off')).toBeTruthy();
      for (const key of ['mcpReadTools', 'mcpWriteSettings', 'mcpReadChats', 'mcpControlChats', 'mcpDangerous', 'claudeChrome', 'intelFiles', 'notExisting']) {
        expect(await err(r.bridge.call('idx_settings_set', { key, value: true }), 'not_allowed'), key).toContain('not a setting an agent may use');
        expect(await err(r.bridge.call('idx_settings_reset', { key }), 'not_allowed'), key).toBeTruthy();
      }
      on(r, 'dangerous');
      expect(await ok(r.bridge.call('idx_settings_set', { key: 'agentsControlMacApps', value: true }))).toMatchObject({ changed: true });
      expect(r.bridge.state().changes[0]?.group).toBe('dangerous');
      expect(r.settings.get().mcpControlChats).toBeUndefined();
    });

    it('validates against the setting\'s own schema (type, range, enum, object shape) and size', async () => {
      on(r, 'settings', 'dangerous');
      for (const [key, value] of [['tidyEmptyChats', 1], ['sandboxCleanupDays', true], ['sandboxCleanupDays', 1.5], ['sandboxCleanupDays', 1_000_000], ['chatIdleStopMinutes', -50],
        ['keepAwake', 'sometimes'], ['spendAlerts', { dayUsd: -1 }], ['supervisorOff', ['nope']], ['composerVim', null]] as Array<[string, unknown]>) {
        expect(await err(r.bridge.call('idx_settings_set', { key, value }), 'bad_input'), `${key}=${JSON.stringify(value)}`).toContain('was not changed');
      }
      expect(await err(r.bridge.call('idx_settings_set', { key: 'trackerBaseUrl', value: 'x'.repeat(L.valueMaxBytes + 1) }), 'too_big')).toBeTruthy();
      expect(r.bridge.state().changes).toEqual([]);
      expect(await ok(r.bridge.call('idx_settings_set', { key: 'spendAlerts', value: { dayUsd: 5, atMonthLimit: 'warn' } }))).toMatchObject({ new: { dayUsd: 5, atMonthLimit: 'warn' } });
    });

    it('undo refuses when the setting has moved since', async () => {
      on(r, 'settings');
      const d = await ok(r.bridge.call('idx_settings_set', { key: 'sandboxCleanupDays', value: 14 }));
      r.settings.set({ sandboxCleanupDays: 3 });
      await expect(r.bridge.undo(String(d.changeId))).rejects.toThrow('changed since');
      expect(r.settings.get().sandboxCleanupDays).toBe(3);
    });

    it('phone alerts: set, logged with Undo; an unknown phone is not_found', async () => {
      on(r, 'settings');
      const d = await ok(r.bridge.call('idx_alerts_set', { deviceId: 'ph1', kinds: { finished: true } }));
      expect(d).toMatchObject({ changed: true, kinds: { finished: true } });
      await ok(r.bridge.call('idx_undo', { changeId: String(d.changeId) }));
      expect(r.app.alerts.kinds.finished).toBe(false);
      expect(await err(r.bridge.call('idx_alerts_set', { deviceId: 'nope', enabled: false }), 'not_found')).toBeTruthy();
      expect(await err(r.bridge.call('idx_alerts_set', { deviceId: 'ph1', kinds: { bogus: true } }), 'bad_input')).toBeTruthy();
    });
  });

  describe('chats', () => {
    beforeEach(() => { on(r, 'chats'); });

    it('create: in a project with CLI, model, mode, title and first message; Undo archives it (never deletes)', async () => {
      // IDX-1271: without "Act for me" a started chat never gets more than Ask first (the mode asked for is lowered and said so).
      const d = await ok(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude', model: 'm-large', mode: 'accept-edits', title: 'Helper', message: 'Do the thing' }));
      expect(d).toMatchObject({ projectId: P1, cli: 'claude', model: 'm-large', mode: 'ask', modeLowered: { asked: 'accept-edits', used: 'ask' }, messageId: expect.any(String) });
      expect(r.app.acting()).toEqual(['session.create', 'session.send']);
      await ok(r.bridge.call('idx_undo', { changeId: String(d.changeId) }));
      expect(r.app.sessions.find((x) => x.id === d.chatId)?.archived).toBe(true);
      expect(await err(r.bridge.call('idx_chat_create', { projectId: '33333333-3333-4333-8333-333333333333', cli: 'claude' }), 'not_found')).toBeTruthy();
    });

    it('Bypass above the chat\'s own mode is lowered (create) or needs "Act for me" (set); a metered account the person has not confirmed answers needs_person', async () => {
      expect(await ok(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude', mode: 'bypass' }))).toMatchObject({ mode: 'ask', modeLowered: { asked: 'bypass', used: 'ask' } });
      expect(await err(r.bridge.call('idx_chat_set', { chatId: 's3', mode: 'bypass' }), 'switch_off')).toBeTruthy();
      r.app.fail['session.create'] = new RpcError(RpcErrorCode.Conflict, 'This account is billed per token: confirm it for this project first');
      expect(await err(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude' }), 'needs_person')).toContain('billed per token');
    });

    it('send, interrupt, archive (Undo brings it back), rename and model/mode with Undo; open shows it on the Mac', async () => {
      expect(await ok(r.bridge.call('idx_chat_send', { chatId: 's3', text: 'hello', delivery: 'now' }))).toMatchObject({ delivery: 'now' });
      expect(r.app.calls.find((c) => c.method === 'session.send')?.params).toEqual({ id: 's3', input: { text: 'hello', delivery: 'now' } });
      expect(await ok(r.bridge.call('idx_chat_interrupt', { chatId: 's2' }))).toMatchObject({ stopped: true });
      expect(await ok(r.bridge.call('idx_chat_interrupt', { chatId: 's3' }))).toMatchObject({ stopped: false });
      const a = await ok(r.bridge.call('idx_chat_archive', { chatId: 's3' }));
      expect(await ok(r.bridge.call('idx_chat_archive', { chatId: 's3' }))).toMatchObject({ changed: false });
      expect(await err(r.bridge.call('idx_chat_send', { chatId: 's3', text: 'x' }), 'conflict')).toContain('archived');
      await ok(r.bridge.call('idx_undo', { changeId: String(a.changeId) }));
      expect(r.app.sessions.find((x) => x.id === 's3')?.archived).toBe(false);
      const n = await ok(r.bridge.call('idx_chat_rename', { chatId: 's3', title: 'Renamed' }));
      await ok(r.bridge.call('idx_undo', { changeId: String(n.changeId) }));
      expect(r.app.sessions.find((x) => x.id === 's3')?.title).toBe('Idle one');
      const m = await ok(r.bridge.call('idx_chat_set', { chatId: 's3', model: 'm-large', mode: 'plan' }));
      expect(m).toMatchObject({ model: 'm-large', mode: 'plan', changed: true });
      await ok(r.bridge.call('idx_undo', { changeId: String(m.changeId) }));
      expect(r.app.sessions.find((x) => x.id === 's3')).toMatchObject({ model: 'm-small', permissionMode: 'ask' });
      expect(await ok(r.bridge.call('idx_chat_open', { chatId: 's3' }))).toMatchObject({ shown: true });
      expect(r.revealed).toEqual([{ projectId: P2, sessionId: 's3' }]);
      r.revealAnswers.push('noticed');
      expect(await ok(r.bridge.call('idx_chat_open', { chatId: 's3' }))).toMatchObject({ shown: false, outcome: 'noticed', note: OPEN_CHAT_ASK.copy.noticed });
      expect(await err(r.bridge.call('idx_chat_open', {}), 'bad_input')).toBeTruthy();
    });

    it('jobs: stop a chat\'s program or a background agent; exactly one of the two', async () => {
      expect(await ok(r.bridge.call('idx_job_stop', { chatId: 's2' }))).toMatchObject({ chatId: 's2' });
      expect(await ok(r.bridge.call('idx_job_stop', { agentId: 'ag1' }))).toMatchObject({ stopped: 'stopped' });
      expect(await err(r.bridge.call('idx_job_stop', { agentId: 'zz' }), 'not_found')).toBeTruthy();
      expect(await err(r.bridge.call('idx_job_stop', {}), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_job_stop', { chatId: 's2', agentId: 'ag1' }), 'bad_input')).toBeTruthy();
    });

    it('IDX-1753: dismiss error clears only the error item; the chat stays; a chat cannot do it to itself', async () => {
      r.app.attention.push({ sessionId: 's3', projectId: P2, kind: 'error', since: 7 });
      expect(await ok(r.bridge.call('idx_chat_dismiss_error', { chatId: 's3' }, 's2'))).toMatchObject({ chatId: 's3', dismissed: true, changed: true });
      expect(r.app.attention.map((a) => a.sessionId)).toEqual(['s1']);
      expect(r.app.sessions.find((x) => x.id === 's3')).toBeTruthy();
      expect(await ok(r.bridge.call('idx_chat_dismiss_error', { chatId: 's3' }, 's2'))).toMatchObject({ dismissed: false, changed: false });
      r.app.attention.push({ sessionId: 's2', projectId: P1, kind: 'error', since: 8 });
      expect(await err(r.bridge.call('idx_chat_dismiss_error', { chatId: 's2' }, 's2'), 'not_allowed')).toBe('A chat cannot do this to itself.');
      expect(r.app.attention.some((a) => a.sessionId === 's2')).toBe(true);
    });

    it('a chat cannot act on itself (send, stop, archive, change, answer)', async () => {
      on(r, 'dangerous');
      for (const [tool, a] of [['idx_chat_send', { chatId: 's1', text: 'x' }], ['idx_chat_interrupt', { chatId: 's1' }], ['idx_chat_archive', { chatId: 's1' }], ['idx_chat_dismiss_error', { chatId: 's1' }],
        ['idx_chat_set', { chatId: 's1', model: 'x' }], ['idx_job_stop', { chatId: 's1' }], ['idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }]] as Array<[string, Record<string, unknown>]>) {
        expect(await err(r.bridge.call(tool, a, 's1'), 'not_allowed'), tool).toBe('A chat cannot do this to itself.');
      }
      expect(r.app.acting()).toEqual([]);
    });
  });

  describe('work list tools (IDX-1587)', () => {
    it('add and list: a master-made row with its owner chat; priority is the master\'s; the change is logged with Undo', async () => {
      const a = await ok(r.bridge.call('idx_work_add', { title: 'Ship the thing', priority: 'high', ticket: 'IDX-9', chatId: 's3' }, 'm1'));
      expect(a).toMatchObject({ title: 'Ship the thing', priority: 'high', priorityBy: 'master', createdBy: 'master', ticket: 'IDX-9', changed: true, owner: { chatId: 's3', cli: 'claude', model: 'm-small' } });
      expect(r.bridge.state().changes[0]).toMatchObject({ tool: 'idx_work_add', group: 'orchestrate', caller: 'm1', undo: { kind: 'work' } });
      const list = await ok(r.bridge.call('idx_work_list', {}));
      expect((list.items as Array<{ title: string }>).map((x) => x.title)).toEqual(['Ship the thing']);
      expect(list.counts).toEqual({ open: 1, needsYou: 0, done: 0 });
      // Undo of an add closes the item (nothing is deleted).
      await ok(r.bridge.call('idx_undo', { changeId: r.bridge.state().changes[0]!.id }));
      expect(r.app.works[0]?.closed).toBe(true);
    });

    it('titles and "what it did" are chat text: left out without "Chat titles and text"', async () => {
      await ok(r.bridge.call('idx_work_add', { title: 'Ship', chatId: 's3' }));
      r.app.works[0]!.did = 'It fixed the thing.';
      expect(JSON.stringify(await ok(r.bridge.call('idx_work_list', {})))).toContain('It fixed the thing.');
      r.settings.set({ mcpReadChats: false });
      const bare = JSON.stringify(await ok(r.bridge.call('idx_work_list', {})));
      expect(bare).not.toContain('It fixed the thing.');
      expect(bare).not.toContain('Idle one');
      expect(await err(r.bridge.call('idx_work_find', { query: 'Ship' }), 'switch_off')).toContain(CONTROL_GROUPS.chatText.label);
    });

    it('a thread name rides idx_work_add and idx_work_update (and a null removes it)', async () => {
      const added = await ok(r.bridge.call('idx_work_add', { title: 'Counters', group: 'Landing page' }));
      expect(added).toMatchObject({ group: 'Landing page' });
      expect(await ok(r.bridge.call('idx_work_update', { id: added.id as string, group: 'Home page' }))).toMatchObject({ changed: true, group: 'Home page' });
      expect(await ok(r.bridge.call('idx_work_update', { id: added.id as string, group: null }))).toMatchObject({ changed: true, group: null });
    });

    it('find quotes the text with its time and chat', async () => {
      await ok(r.bridge.call('idx_work_add', { title: 'Ship the thing' }));
      const d = await ok(r.bridge.call('idx_work_find', { query: 'Ship' }));
      expect((d.rows as Array<Record<string, unknown>>)[0]).toMatchObject({ kind: 'item', matchedOn: 'title', excerpt: 'old text', excerptAt: 5, excerptChatId: 's3', excerptMessageId: 'm9' });
    });

    it('update: close, reopen, ticket and link are logged and Undo puts them back; unchanged input changes nothing', async () => {
      await ok(r.bridge.call('idx_work_add', { title: 'Ship' }));
      const id = r.app.works[0]!.id;
      expect(await ok(r.bridge.call('idx_work_update', { id, closed: true, ticket: 'IDX-3', linkChatId: 's3' }, 'm1'))).toMatchObject({ changed: true, closed: true, ticket: 'IDX-3', state: 'done' });
      expect(r.app.works[0]?.chats.map((c) => c.sessionId)).toEqual(['s3']);
      expect(await ok(r.bridge.call('idx_work_update', { id, closed: true }))).toMatchObject({ changed: false });
      await ok(r.bridge.call('idx_undo', { changeId: r.bridge.state().changes[0]!.id }));
      expect(r.app.works[0]).toMatchObject({ closed: false, ticket: null });
      expect(r.app.works[0]?.chats).toEqual([]);
      expect(await ok(r.bridge.call('idx_work_update', { id, closed: false }))).toMatchObject({ changed: false });
    });

    it('a chat never changes the item it owns, never owns one it adds, and never overrides the person\'s priority', async () => {
      await ok(r.bridge.call('idx_work_add', { title: 'Mine', chatId: 's3' }));
      const id = r.app.works[0]!.id;
      for (const a of [{ closed: true }, { title: 'New' }, { ticket: 'IDX-1' }, { priority: 'low' }, { linkChatId: 's2' }]) {
        expect(await err(r.bridge.call('idx_work_update', { id, ...a }, 's3'), 'not_allowed'), JSON.stringify(a)).toBe('A chat does not change the item it owns. Ask the person.');
      }
      expect(await err(r.bridge.call('idx_work_add', { title: 'Self', chatId: 's2' }, 's2'), 'not_allowed')).toBe('A chat cannot make itself the owner of an item.');
      // Another chat may change it, but not a priority the person set.
      r.app.works[0]!.priorityBy = 'person';
      expect(await err(r.bridge.call('idx_work_update', { id, priority: 'high' }, 's2'), 'not_allowed')).toBe('The person set this priority. Ask them before it changes.');
      expect(await ok(r.bridge.call('idx_work_update', { id, ticket: 'IDX-2' }, 's2'))).toMatchObject({ ticket: 'IDX-2' });
      expect(await err(r.bridge.call('idx_work_update', { id: 'nope', closed: true }), 'not_found')).toBeTruthy();
    });

    it('refuses wrong shapes before the app is asked', async () => {
      const before = r.app.calls.length;
      for (const [tool, a] of [
        ['idx_work_add', { title: '' }], ['idx_work_add', { title: '   ' }], ['idx_work_add', { title: 'x', priority: 'urgent' }], ['idx_work_add', { title: 'x', ticket: 'T'.repeat(41) }],
        ['idx_work_add', { title: 'x'.repeat(201) }], ['idx_work_add', { title: 'x', extra: 1 }], ['idx_work_add', { title: 7 }],
        ['idx_work_update', {}], ['idx_work_update', { id: 'w1', closed: 'yes' }], ['idx_work_update', { id: 'w1', priority: 'normalish' }], ['idx_work_update', { id: 'w1', ticket: '' }],
        ['idx_work_find', { query: 'a' }], ['idx_work_find', {}], ['idx_work_find', { query: 'ok', limit: 500 }], ['idx_work_list', { limit: 0 }], ['idx_work_list', { projectId: 'not-a-guid' }],
      ] as Array<[string, Record<string, unknown>]>) expect(await err(r.bridge.call(tool, a), 'bad_input'), `${tool} ${JSON.stringify(a)}`).toBeTruthy();
      expect(r.app.calls.length).toBe(before);
    });
  });

  describe('approvals ("Act for me")', () => {
    it('answering needs "Act for me"; then allow/deny reaches the chat once; a second answer is a conflict; unknown is not_found', async () => {
      expect(await err(r.bridge.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }), 'switch_off')).toContain(CONTROL_GROUPS.dangerous.label);
      on(r, 'dangerous');
      // IDX-1420: a calling chat allows another chat's request only from Run without asking.
      expect(await err(r.bridge.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }, 'other-chat'), 'not_allowed')).toBeTruthy();
      r.app.sessions.push(r.app.chat({ id: 'other-chat', projectId: P1, title: 'Caller', status: 'idle', permissionMode: 'bypass' }));
      expect(await ok(r.bridge.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }, 'other-chat'))).toMatchObject({ answered: 'allow' });
      expect(await err(r.bridge.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }), 'conflict')).toBeTruthy();
      expect(await err(r.bridge.call('idx_approval_answer', { chatId: 's1', approvalId: 'nope', decision: 'deny' }), 'not_found')).toBeTruthy();
      expect(await err(r.bridge.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'always' }), 'bad_input')).toBeTruthy();
      expect(r.bridge.state().changes[0]).toMatchObject({ tool: 'idx_approval_answer', caller: 'other-chat', group: 'dangerous', what: 'Allowed Bash in a chat' });
    });
  });

  describe('guards', () => {
    it('Labs off refuses every tool with code off; Read off refuses every tool; nothing reaches the app', async () => {
      for (const g of Object.keys(CONTROL_GROUPS) as ControlGroup[]) on(r, g);
      r.lab.on = false;
      for (const t of CONTROL_TOOLS.filter((x) => !isLeadGate(x.name))) expect(await err(r.bridge.call(t.name, args(t.name)), 'off'), t.name).toBe(CLI_BRIDGE.copy.off);
      for (const name of LEAD.gate) expect(await err(r.bridge.call(name, args(name)), 'not_verified'), name).toBeTruthy();
      r.lab.on = true;
      r.settings.set({ mcpReadTools: false });
      for (const t of CONTROL_TOOLS.filter((x) => !isLeadGate(x.name))) expect(await err(r.bridge.call(t.name, args(t.name)), 'switch_off'), t.name).toBeTruthy();
      for (const name of LEAD.gate) expect(await err(r.bridge.call(name, args(name)), 'not_verified'), name).toBeTruthy();
      expect(r.app.calls).toEqual([]);
      expect(await err(r.bridge.call('nope', {}), 'not_found')).toContain('Unknown tool');
    });

    it('each group that ships off stays gated, and the refusal names the switch', async () => {
      for (const t of CONTROL_TOOLS.filter((x) => x.group !== 'read' && !CONTROL_GROUPS[x.group].default && x.name !== 'idx_undo' && !isLeadGate(x.name))) {
        expect(await err(r.bridge.call(t.name, args(t.name)), 'switch_off'), t.name).toContain(CONTROL_GROUPS[t.group].label);
      }
      expect(r.app.acting()).toEqual([]);
      expect(r.bridge.state().changes).toEqual([]);
    });

    it('bad input: unknown fields, wrong types, missing fields, too long text, are refused before anything runs', async () => {
      for (const g of Object.keys(CONTROL_GROUPS) as ControlGroup[]) on(r, g);
      for (const t of CONTROL_TOOLS) expect(await err(r.bridge.call(t.name, { ...args(t.name), bogus: 1 }), 'bad_input'), t.name).toBeTruthy();
      expect(await err(r.bridge.call('idx_chat_send', { chatId: 's3' }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_chat_send', { chatId: 's3', text: 'x'.repeat(L.textMaxChars + 1) }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_chat_create', { projectId: 'not-a-uuid', cli: 'claude' }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'shell' }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_chats_list', { limit: L.listMax + 1 }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_chat_wait', { chatId: 's3', timeoutSec: L.waitMaxSec + 1 }), 'bad_input')).toBeTruthy();
      expect(r.app.acting()).toEqual([]);
    });

    it('a too-big answer is refused with too_big and a hint, not truncated silently', async () => {
      r.app.projects = Array.from({ length: 150 }, (_, i) => ({ ...r.app.projects[0]!, id: `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`, path: `/w/${'x'.repeat(1500)}${i}` }));
      expect(await err(r.bridge.call('idx_projects_list', { limit: 150 }), 'too_big')).toContain('fewer rows');
      expect(await ok(r.bridge.call('idx_projects_list', { limit: 5 }))).toMatchObject({ total: 150, truncated: true });
    });

    it('rate limits: per group, and starts/sends across callers; the refusal says when to retry', async () => {
      on(r, 'chats');
      const sends = await Promise.all(Array.from({ length: L.sendsPerMinute + 3 }, (_, i) => r.bridge.call('idx_chat_send', { chatId: 's3', text: `m${i}` })));
      expect(sends.filter((x) => x.ok)).toHaveLength(L.sendsPerMinute);
      const limited = sends.filter((x) => !x.ok) as Array<{ code?: string; retryAfterMs?: number }>;
      expect(limited.map((x) => x.code)).toEqual(['rate_limited', 'rate_limited', 'rate_limited']);
      expect(limited[0]?.retryAfterMs).toBeGreaterThan(0);
      env.tick(61_000);
      expect((await r.bridge.call('idx_chat_send', { chatId: 's3', text: 'again' })).ok).toBe(true);
    });

    it('concurrent calls with one idempotency key run the change once and all get the same answer', async () => {
      on(r, 'chats');
      const same = await Promise.all(Array.from({ length: 8 }, () => r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude', idempotencyKey: 'k-1' })));
      const ids = new Set(same.map((x) => (x as { data: { chatId: string } }).data.chatId));
      expect(ids.size).toBe(1);
      expect(r.app.calls.filter((c) => c.method === 'session.create')).toHaveLength(1);
      expect(same.filter((x) => (x as { data: { replayed?: boolean } }).data.replayed === true)).toHaveLength(7);
      expect(r.bridge.state().changes.filter((c) => c.tool === 'idx_chat_create')).toHaveLength(1);
    });

    it('IDX-1366 review P-9: one chat reusing another chat\'s idempotency key gets its own run, not the other chat\'s answer', async () => {
      on(r, 'chats');
      const a = await ok(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude', idempotencyKey: 'shared-k' }, 's1'));
      const b = await ok(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude', idempotencyKey: 'shared-k' }, 's2'));
      expect((b as { replayed?: boolean }).replayed).toBeUndefined();
      expect((b as { chatId: string }).chatId).not.toBe((a as { chatId: string }).chatId);
      expect(r.app.calls.filter((c) => c.method === 'session.create')).toHaveLength(2);
      const again = await ok(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude', idempotencyKey: 'shared-k' }, 's1'));
      expect(again).toMatchObject({ chatId: (a as { chatId: string }).chatId, replayed: true });
    });

    it('a refusal is not remembered under its key: a retry after fixing the switch really runs', async () => {
      r.settings.set({ mcpWriteSettings: false });
      const first = await r.bridge.call('idx_settings_set', { key: 'composerVim', value: true, idempotencyKey: 'k-2' });
      expect(first.ok).toBe(false);
      on(r, 'settings');
      expect(await ok(r.bridge.call('idx_settings_set', { key: 'composerVim', value: true, idempotencyKey: 'k-2' }))).toMatchObject({ changed: true });
    });

    it('concurrent changes to different chats and settings all land, each logged once', async () => {
      on(r, 'chats', 'settings');
      const res = await Promise.all([
        r.bridge.call('idx_chat_rename', { chatId: 's3', title: 'A' }), r.bridge.call('idx_chat_archive', { chatId: 's2' }),
        r.bridge.call('idx_settings_set', { key: 'composerVim', value: true }), r.bridge.call('idx_settings_set', { key: 'tidyEmptyChats', value: false }),
      ]);
      expect(res.every((x) => x.ok)).toBe(true);
      expect(r.bridge.state().changes.map((c) => c.tool).sort()).toEqual(['idx_chat_archive', 'idx_chat_rename', 'idx_settings_set', 'idx_settings_set']);
    });

    it('secrets never appear: setting values that look like keys are masked; the last guard still withholds anything left', async () => {
      on(r, 'settings', 'chatText', 'dangerous');
      r.settings.set({ claudePath: `/x/${SECRET}`, trackerBaseUrl: `https://t.example/${SECRET}/{key}` });
      const outputs: string[] = [];
      for (const t of CONTROL_TOOLS.filter((x) => x.effect === 'read')) outputs.push(JSON.stringify(await r.bridge.call(t.name, args(t.name))));
      outputs.push(JSON.stringify(r.bridge.state()));
      const all = outputs.join('\n');
      expect(all).not.toContain('SECRETSECRET');
      expect(all).toContain(HIDDEN);
      const leaky = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, projects: { list: () => [{ id: 'p1', name: 'x'.repeat(5) }] }, labs: () => ({ features: [{ id: 'z', name: SECRET, what: '', writes: '', since: '0', ships: 'on', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null }] }) });
      expect(JSON.stringify(await leaky.call('idx_about', {}))).not.toContain('SECRETSECRET');
    });

    it('an app failure is a plain failed refusal with no stack; an app NotFound keeps its code', async () => {
      r.app.fail['attention.list'] = new Error('boom at /secret/path.ts:12');
      expect(await err(r.bridge.call('idx_chats_list', {}), 'failed')).toBe('The app could not do that.');
      r.app.fail['attention.list'] = new RpcError(RpcErrorCode.NotFound, 'gone');
      expect(await err(r.bridge.call('idx_chats_list', {}), 'not_found')).toBe('gone');
    });
  });

  describe('change log', () => {
    it('keeps the newest rows; a corrupt log is ignored; rows from before this version still undo', async () => {
      env.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(CLI_BRIDGE.changesKey, '{not json');
      expect(r.bridge.state().changes).toEqual([]);
      const old = [{ id: 'old1', at: 1, key: 'composerVim', from: false, to: true }];
      r.settings.set({ composerVim: true });
      env.deps.db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(old), CLI_BRIDGE.changesKey);
      await r.bridge.undo('old1');
      expect(r.settings.get().composerVim).toBe(false);
      on(r, 'settings');
      for (let i = 0; i < L.auditMax + 3; i++) { env.tick(2_100); await ok(r.bridge.call('idx_settings_set', { key: 'composerVim', value: i % 2 === 0 })); }
      expect(r.bridge.state().changes).toHaveLength(L.auditMax);
      const listed = await ok(r.bridge.call('idx_changes_list', { limit: 2 }));
      expect(listed.changes).toEqual([expect.objectContaining({ tool: 'idx_settings_set', canUndo: true }), expect.objectContaining({ canUndo: true })]);
    });

    it('a send or an answer is logged but cannot be undone', async () => {
      on(r, 'chats');
      await ok(r.bridge.call('idx_chat_send', { chatId: 's3', text: 'x' }));
      const id = r.bridge.state().changes[0]!.id;
      expect(await err(r.bridge.call('idx_undo', { changeId: id }), 'not_allowed')).toContain('cannot be undone');
      expect(((await ok(r.bridge.call('idx_changes_list', {}))).changes as Array<{ canUndo: boolean }>)[0]?.canUndo).toBe(false);
    });
  });

  it('Settings state: every group with its switch and default; the command registers the server once, for the user, pinned to this data folder', () => {
    const st = r.bridge.state();
    expect(st.groups?.map((g) => [g.id, g.on, g.isDefault])).toEqual([['read', true, true], ['chatText', true, true], ['settings', true, true], ['chats', true, true], ['dangerous', false, true], ['memory', true, true], ['orchestrate', true, true]]);
    expect(st.tools.map((t) => t.name)).toEqual(CONTROL_TOOLS.map((t) => t.name));
    expect(st.command).toBe("claude mcp add idx --scope user -e ELECTRON_RUN_AS_NODE=1 -- '/App/IDX' '/App/mcp/bin.js' --data-dir '/data'");
    expect(cliBridgeCommand({ dataDir: "/d'x", execPath: '/usr/bin/node', binPath: '/b.js', embedded: false })).toBe("claude mcp add idx --scope user -- '/usr/bin/node' '/b.js' --data-dir '/d'\\''x'");
  });
  it('IDX-1327: a path under the home folder is written from ~, and the line still works when pasted', () => {
    const line = cliBridgeCommand({ home: '/Users/sam', dataDir: '/Users/sam/Library/Application Support/IDX', execPath: '/Users/sam/Applications/IDX.app/Contents/MacOS/IDX', binPath: '/Applications/IDX.app/mcp/bin.js', embedded: false });
    expect(line).toBe("claude mcp add idx --scope user -- ~/Applications/IDX.app/Contents/MacOS/IDX '/Applications/IDX.app/mcp/bin.js' --data-dir ~/'Library/Application Support/IDX'");
    expect(line).not.toContain('/Users/sam');
    expect(shellPath('/Users/sam', '/Users/sam')).toBe('~');
    expect(shellPath('/Users/samantha/x', '/Users/sam')).toBe("'/Users/samantha/x'"); // another account that starts with the same letters is not home
    expect(shellPath("/Users/sam/it's here/x", '/Users/sam/')).toBe("~/'it'\\''s here/x'");
  });
});

/** IDX-1271: a lead agent through the app's own server: who calls, the swarm, workers, memory suggestions, mode ceilings and the audit. */
describe('IDX-1747 a chat inside the app changes ordinary settings; person-only ones stay the person\'s', () => {
  let env: TestEnv; let r: Rig; let b: CliBridge; let id: CallerIdentity;
  const told: Array<{ keys: string[]; by: { chatId: string; changeId: string } }> = [];
  /** A chat's own tool server: verified chat id and token, scoped connection (what every chat started in the app gets). */
  const chat = (who: string, tool: string, a: Record<string, unknown> = {}) => b.call(tool, a, who, id.token(who), { scoped: true });
  /** The app's own full-token helper, acting for a chat id it names. */
  const helper = (who: string, tool: string, a: Record<string, unknown> = {}) => b.call(tool, a, who, id.token(who));
  beforeEach(() => {
    env = makeTestEnv(); r = rig(env); told.length = 0;
    id = new CallerIdentity(env.deps.db);
    b = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, identity: id, settingChangedBy: (p) => { told.push(p); } });
  });
  afterEach(() => env.cleanup());

  it('a chat changes an ordinary setting, the windows are told who did it, and the chat can Undo its own change', async () => {
    const d = await ok(chat('s3', 'idx_settings_set', { key: 'keepAwake', value: 'never' }));
    expect(d).toMatchObject({ key: 'keepAwake', new: 'never', changed: true });
    expect(r.settings.get().keepAwake).toBe('never');
    expect(told).toEqual([{ keys: ['keepAwake'], by: { chatId: 's3', changeId: d.changeId } }]);
    expect(b.state().changes[0]).toMatchObject({ key: 'keepAwake', caller: 's3', group: 'settings' });
    expect(await ok(chat('s3', 'idx_undo', { changeId: String(d.changeId) }))).toMatchObject({ undone: true });
    expect(r.settings.get().keepAwake).toBeUndefined();
    const reset = await ok(chat('s3', 'idx_settings_set', { key: 'composerVim', value: true }));
    expect(reset.changed).toBe(true);
    expect(await ok(chat('s3', 'idx_settings_reset', { key: 'composerVim' }))).toMatchObject({ changed: true });
    expect(r.settings.get().composerVim).toBeUndefined();
  });

  it('every person-only setting is refused for a chat with its plain reason, set and reset, even with every switch on; nothing changes or is logged', async () => {
    on(r, 'settings', 'dangerous');
    const person = Object.entries(CONTROL_SETTINGS).filter(([, row]) => row.access === 'person');
    expect(person.length).toBeGreaterThan(20);
    for (const [key, row] of person) {
      env.tick(60_000); // past the per-minute settings limit: every refusal here is the class, never the rate
      const value = row.default === null || row.default === undefined ? true : row.default;
      const why = await err(chat('s3', 'idx_settings_set', { key, value }), 'not_allowed');
      expect(why, key).toBe(PERSON_ONLY.refused(key, PERSON_ONLY.why[row.why!]));
      expect(await err(chat('s3', 'idx_settings_reset', { key }), 'not_allowed'), key).toContain('only the person');
    }
    for (const key of ['approvalTimeoutSec', 'claudePath', 'bypassNoticeKeyFile', 'workingRules', 'usageTracking', 'notifyAttention', 'notifyKindApproval', 'notifyKindQuestion', 'notifyKindFailure', 'autonomousStart', 'quietFilesAskFirst']) {
      expect(CONTROL_SETTINGS[key]?.access, key).toBe('person');
    }
    expect(b.state().changes).toEqual([]);
    expect(told).toEqual([]);
    expect(r.settings.get().usageTracking).toBeUndefined();
  });

  it('Undo: a chat undoes only its own change, never a person-only one (even one made under its name), and an unknown caller undoes nothing', async () => {
    on(r, 'dangerous');
    const mine = await ok(chat('s3', 'idx_settings_set', { key: 'keepAwake', value: 'always' }));
    expect(await err(chat('s1', 'idx_undo', { changeId: String(mine.changeId) }), 'not_allowed')).toBe(SCOPED_COPY.undoNotOwn);
    expect(await err(b.call('idx_undo', { changeId: String(mine.changeId) }, 's3', undefined, { scoped: true }), 'not_allowed')).toBe(SCOPED_COPY.undoNotOwn);
    expect(r.settings.get().keepAwake).toBe('always');
    // The app's own helper changes a person-only setting for chat s3 ("Act for me" on): s3's tool server still cannot take it back.
    const held = await ok(helper('s3', 'idx_settings_set', { key: 'notifyAttention', value: false }));
    expect(b.state().changes[0]).toMatchObject({ key: 'notifyAttention', caller: 's3' });
    expect(await err(chat('s3', 'idx_undo', { changeId: String(held.changeId) }), 'not_allowed')).toBe(SCOPED_COPY.undoPersonOnly);
    expect(r.settings.get().notifyAttention).toBe(false);
    // Fails closed: only setting changes. A chat's own archive and a phone-alert change under its name stay the person's to undo.
    on(r, 'chats', 'settings');
    const archived = await ok(chat('s1', 'idx_chat_archive', { chatId: 's2' }));
    expect(await err(chat('s1', 'idx_undo', { changeId: String(archived.changeId) }), 'not_allowed')).toBe(SCOPED_COPY.undoOnlySettings);
    expect(r.app.sessions.find((x) => x.id === 's2')?.archived).toBe(true);
    const alerts = await ok(helper('s3', 'idx_alerts_set', { deviceId: 'ph1', kinds: { finished: true } }));
    expect(b.state().changes[0]).toMatchObject({ key: 'phone alerts', caller: 's3' });
    expect(await err(chat('s3', 'idx_undo', { changeId: String(alerts.changeId) }), 'not_allowed')).toBe(SCOPED_COPY.undoOnlySettings);
    expect(r.app.alerts.kinds.finished).toBe(true);
  });

  it('the ticket address is the person\'s (it leaves the Mac) and only an https address is stored', async () => {
    expect(await err(chat('s3', 'idx_settings_set', { key: 'trackerBaseUrl', value: 'https://t.example/browse/{key}' }), 'not_allowed')).toContain('only the person');
    on(r, 'dangerous');
    for (const value of ['http://t.example/browse/{key}', 'javascript:alert(1)', 't.example/browse']) {
      expect(await err(helper('s3', 'idx_settings_set', { key: 'trackerBaseUrl', value }), 'bad_input'), value).toContain('was not changed');
    }
    expect(await ok(helper('s3', 'idx_settings_set', { key: 'trackerBaseUrl', value: 'https://t.example/browse/{key}' }))).toMatchObject({ changed: true });
    expect(() => r.settings.set({ trackerBaseUrl: 'http://t.example/{key}' })).toThrow();
    expect(r.settings.get().trackerBaseUrl).toBe('https://t.example/browse/{key}');
  });

  it('every other guard holds: the Change settings switch, hidden settings, approvals and phone alerts', async () => {
    r.settings.set({ mcpWriteSettings: false });
    expect(await err(chat('s3', 'idx_settings_set', { key: 'keepAwake', value: 'never' }), 'switch_off')).toContain(CONTROL_GROUPS.settings.label);
    on(r, 'settings', 'dangerous');
    for (const key of ['mcpWriteSettings', 'mcpDangerous', 'workersAtOnce', 'claudeChrome']) expect(await err(chat('s3', 'idx_settings_set', { key, value: true }), 'not_allowed'), key).toContain('not a setting an agent may use');
    expect(await err(chat('s3', 'idx_alerts_set', { deviceId: 'ph1', enabled: false }), 'not_allowed')).toBe(SCOPED_COPY.refused);
    expect(await err(chat('s3', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }), 'not_allowed')).toBe(SCOPED_COPY.refused);
    expect(r.settings.get().keepAwake).toBeUndefined();
  });
});

describe('IDX-1271 orchestration over the agent server', () => {
  let env: TestEnv; let r: Rig; let b: CliBridge; let id: CallerIdentity; let audit: McpAudit; let mem: MemoryItems;
  const workers: OrchRow[] = [];
  const delegated: unknown[] = [];
  const bringIns: string[] = [];
  const notes: Array<[string, string]> = [];
  let leadEnabled = true;
  let bringOutcome: OrchBringIn = { ok: true, branch: 'idx/abc', files: ['hello-1.txt'], alreadyIn: false, copyRemoved: true, message: 'Brought in 1 file from idx/abc.' };
  const orch = {
    on: () => true,
    delegate: async (p: { mainId: string; task: string; cli: string; profileId?: string | undefined }) => {
      delegated.push(p);
      const row: OrchRow = { childId: `w${workers.length + 1}`, sessionId: 's2', mainId: p.mainId, task: p.task, cli: p.cli as 'claude', profileId: p.profileId ?? 'personal', model: null, state: 'working', createdAt: 1, startedAt: 2, finishedAt: null, lastLine: '' };
      workers.push(row);
      return { status: 'started' as const, row };
    },
    board: (mainId: string) => ({ mainId, perMain: 4, rows: workers.filter((w) => w.mainId === mainId), tokens: null }),
    collect: (childId: string) => { const w = workers.find((x) => x.childId === childId); if (!w) throw new Error('gone'); return w; },
    stop: async (childId: string) => { const w = workers.find((x) => x.childId === childId)!; w.state = 'stopped'; },
    note: async (childId: string, text: string) => { notes.push([childId, text]); },
    leadOn: () => leadEnabled,
    bringIn: async (childId: string): Promise<OrchBringIn> => {
      bringIns.push(childId);
      return bringOutcome;
    },
    mainOf: (sid: string) => { const w = workers.find((x) => x.sessionId === sid); return w ? { mainId: w.mainId, childId: w.childId, task: w.task } : undefined; },
    isChild: (sid: string) => workers.some((x) => x.sessionId === sid),
  };
  const as = (chat: string, tool: string, a: Record<string, unknown> = {}) => b.call(tool, a, chat, id.token(chat));
  beforeEach(() => {
    env = makeTestEnv(); r = rig(env); workers.length = 0; delegated.length = 0; notes.length = 0; leadEnabled = true;
    id = new CallerIdentity(env.deps.db); audit = new McpAudit(env.deps.db, env.deps.now); mem = new MemoryItems(env.deps.db, env.deps.now);
    b = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, identity: id, audit, memoryItems: mem, orchestration: orch, machine: () => ({ load1: 3.14, cores: 24 }) });
  });
  afterEach(() => env.cleanup());

  it('the per-chat server spec: same program as the Settings line, with the chat id and token in its env', () => {
    expect(idxServerSpec({ dataDir: '/d', chatId: 'c1', token: 'tk', execPath: '/App/IDX', binPath: '/b.js', embedded: true }))
      .toEqual({ name: 'idx', command: '/App/IDX', args: ['/b.js', '--data-dir', '/d'], env: { ELECTRON_RUN_AS_NODE: '1', IDX_CHAT_ID: 'c1', IDX_CHAT_TOKEN: 'tk' } });
  });

  it('identity: a chat id with the app\'s token is verified; a bare or wrong claim is an unknown caller and cannot start workers', async () => {
    expect(id.verify('s3', id.token('s3'))).toBe('s3');
    expect(id.verify('s3', id.token('s1'))).toBeUndefined();
    expect(id.verify('s3', undefined)).toBeUndefined();
    expect(new CallerIdentity(env.deps.db).token('s3')).toBe(id.token('s3')); // the secret survives a restart (kept in the database)
    on(r, 'orchestrate');
    expect(await err(b.call('idx_worker_start', { cli: 'claude', task: 'x' }, 's3'), 'not_verified')).toBe(ORCH_MCP.notVerified);
    expect(await err(b.call('idx_worker_start', { cli: 'claude', task: 'x' }, 's3', id.token('s1')), 'not_verified')).toBeTruthy();
    expect(delegated).toEqual([]);
  });

  const item = (o: Partial<WorkRow> & { id: string }): WorkRow => ({
    title: o.id, projectId: 'p1', state: 'open', closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null, onList: true, running: { helpers: 0, jobs: 0 }, newReply: false, createdAt: 1, updatedAt: 1, closedAt: null, createdBy: 'person',
    owner: null, chats: [], lastActivityAt: null, did: null, needs: null, ...o,
  });

  it('IDX-1587 one state word: idx_chats_list, idx_chat_status, idx_workers, idx_swarm and idx_brief agree for every kind of chat, and title and link come from one lookup', async () => {
    const app = r.app;
    const P = app.projects[0]!.id;
    app.sessions.push(
      app.chat({ id: 'dead', projectId: P, title: 'Dead job', status: 'idle', lastEventAt: 9 }),
      app.chat({ id: 'live', projectId: P, title: 'Live job', status: 'idle', lastEventAt: 8 }),
      app.chat({ id: 'fin', projectId: P, title: 'Finished unread', status: 'idle', lastEventAt: 7 }),
    );
    const run: Record<string, { helpers: number; jobs: number; leftover?: number; stale?: number }> = { dead: { helpers: 0, jobs: 0, leftover: 1, stale: 2 }, live: { helpers: 0, jobs: 1 } };
    for (const [i, c] of ['dead', 'live'].entries()) workers.push({ childId: `wx${i}`, sessionId: c, mainId: 's3', task: 't', cli: 'claude', profileId: 'personal', model: null, state: 'working', createdAt: 1 } as unknown as OrchRow);
    const b2 = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, identity: id, audit, memoryItems: mem, orchestration: orch, running: (c) => run[c] ?? { helpers: 0, jobs: 0 } });
    const call = (tool: string, a: Record<string, unknown> = {}) => b2.call(tool, a, 's3', id.token('s3'));
    const expected: Record<string, string> = { s1: 'needs_you', s2: 'working', dead: 'idle', live: 'working', fin: 'idle' };
    const list = ((await ok(call('idx_chats_list', { projectId: P }))).chats as Array<Record<string, unknown>>);
    for (const [cid, st] of Object.entries(expected)) {
      const row = list.find((x) => x.id === cid)!;
      expect(row.state, `chats_list ${cid}`).toBe(st);
      expect((await ok(call('idx_chat_status', { chatId: cid }))).state, `chat_status ${cid}`).toBe(st);
      expect(row.title && String(row.link)).toContain(String(row.title)); // title and link come from the same row
      expect(String(row.link)).toContain(cid);
    }
    // A dead job record is a quiet count, never state.
    expect(list.find((x) => x.id === 'dead')).toMatchObject({ leftoverJobs: 1, staleJobs: 2 });
    expect(list.find((x) => x.id === 'live')).not.toHaveProperty('leftoverJobs');
    const swarm = ((await ok(call('idx_swarm', { projectId: P }))).rows as Array<Record<string, unknown>>);
    for (const [cid, st] of Object.entries(expected)) expect(swarm.find((x) => x.chatId === cid)?.state, `swarm ${cid}`).toBe(st);
    const ws = (await ok(call('idx_workers'))).workers as Array<Record<string, unknown>>;
    expect(ws.find((w) => w.chatId === 'dead')).toMatchObject({ state: 'idle', workerState: 'working', title: 'Dead job' });
    expect(ws.find((w) => w.chatId === 'live')).toMatchObject({ state: 'working', title: 'Live job' });
    expect(String(ws.find((w) => w.chatId === 'live')!.link)).toContain('live');
    workers.length = 0;
  });

  it('IDX-1587 security: a named item is checked BEFORE any worker starts: unknown, closed, another project, no project, or one the caller owns is refused', async () => {
    const app = r.app;
    const callerProject = (app as unknown as { s(id: string): { projectId: string } }).s('s3').projectId;
    app.works.push(item({ id: 'good', projectId: callerProject }), item({ id: 'closed', closed: true, state: 'done', projectId: callerProject }), item({ id: 'other', projectId: 'elsewhere' }), item({ id: 'none', projectId: null }),
      item({ id: 'mine', projectId: callerProject, owner: { sessionId: 's3', missing: false, title: 't', kind: 'claude', model: null } }));
    await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x', itemId: 'nope' }), 'not_found');
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x', itemId: 'closed' }), 'conflict')).toBe(MASTER_CHAT.copy.itemNotOpen);
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x', itemId: 'other' }), 'not_allowed')).toBe(MASTER_CHAT.copy.itemElsewhere);
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x', itemId: 'none' }), 'not_allowed')).toBe(MASTER_CHAT.copy.itemElsewhere);
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x', itemId: 'mine' }), 'not_allowed')).toBe(MASTER_CHAT.copy.ownerOwn);
    // a list: one bad item stops the whole call before the first worker starts
    await err(as('s3', 'idx_worker_start', { workers: [{ cli: 'claude', task: 'A', itemId: 'good' }, { cli: 'claude', task: 'B', itemId: 'other' }] }), 'not_allowed');
    expect(delegated).toEqual([]);
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'ok', accountId: 'personal', itemId: 'good' }));
    expect(delegated).toHaveLength(1);
  });

  it('IDX-1587 security: idx_work_add for a chat that already owns an item is refused (no second item, nothing to Undo)', async () => {
    r.app.works.push(item({ id: 'first', owner: { sessionId: 's3', missing: false, title: 't', kind: 'claude', model: null } }));
    const before = r.app.works.length;
    expect(await err(r.bridge.call('idx_work_add', { title: 'Again', chatId: 's3' }), 'conflict')).toBe(MASTER_CHAT.copy.ownerHasItem);
    expect(r.app.works).toHaveLength(before);
    expect(r.app.works.find((w) => w.id === 'first')!.closed).toBe(false);
  });

  it('IDX-1587: idx_worker_start passes the item to join (one worker, and in a list); no item named passes nothing', async () => {
    const project = (r.app as unknown as { s(id: string): { projectId: string } }).s('s3').projectId;
    r.app.works.push(item({ id: 'item-1', projectId: project }), item({ id: 'item-2', projectId: project }));
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'Join', accountId: 'personal', itemId: 'item-1' }));
    expect(delegated.at(-1)).toMatchObject({ task: 'Join', itemId: 'item-1' });
    await ok(as('s3', 'idx_worker_start', { workers: [{ cli: 'claude', task: 'A', itemId: 'item-2' }, { cli: 'claude', task: 'B' }] }));
    expect(delegated.at(-2)).toMatchObject({ task: 'A', itemId: 'item-2' });
    expect(delegated.at(-1)).not.toHaveProperty('itemId');
  });

  describe('IDX-1587: a coordinator chat needs no Toolbox switch for its job', () => {
    let role: Record<string, 'project' | 'all'>;
    let bm: CliBridge;
    const asM = (chat: string, tool: string, a: Record<string, unknown> = {}) => bm.call(tool, a, chat, id.token(chat));
    beforeEach(() => {
      role = { s1: 'project' };
      bm = new CliBridge({ ...(b as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, masterOf: (c) => role[c] ?? null });
    });

    it('IDX-1836: an ordinary chat reading across projects gets its own project by default; allProjects or a named project widens it, the app master and a caller outside a chat see everything', async () => {
      role = {};
      const ids = (x: Record<string, unknown>) => (x.chats as Array<{ id: string }>).map((c) => c.id).sort();
      expect(ids(await ok(asM('s1', 'idx_chats_list', {})))).toEqual(['s1', 's2']);
      expect(ids(await ok(asM('s1', 'idx_chats_list', { allProjects: true })))).toEqual(['s1', 's2', 's3']);
      expect(ids(await ok(asM('s1', 'idx_chats_list', { projectId: P2 })))).toEqual(['s3']);
      expect(((await ok(asM('s1', 'idx_projects_list', {}))).projects as Array<{ id: string }>).map((x) => x.id)).toEqual([P1]);
      expect(((await ok(asM('s1', 'idx_projects_list', { allProjects: true }))).projects as unknown[]).length).toBe(2);
      expect(ids(await ok(r.bridge.call('idx_chats_list', {})))).toEqual(['s1', 's2', 's3']);
      role = { s1: 'all' };
      expect(ids(await ok(asM('s1', 'idx_chats_list', {})))).toEqual(['s1', 's2', 's3']);
    });

    it('IDX-1846: idx_incidents_list reads the incident record (kind, code, count, ids), filters by kind, and says when recording is off', async () => {
      const { IncidentService } = await import('../src/incidents/incident-service.js');
      let tracking: boolean | undefined;
      const svc = new IncidentService({ db: env.deps.db, now: () => 5_000, settings: { get: () => ({ usageTracking: tracking }) } as never, appVersion: '9.9.9', root: env.root, log: () => undefined });
      svc.record('start-failure', 'chat.hung', { sessionId: 's1', projectId: P1 });
      svc.record('start-failure', 'chat.hung', { sessionId: 's1', projectId: P1 });
      svc.record('send-failed', 'failure.network', { sessionId: 's2' });
      const b2 = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, incidents: svc });
      const all = await ok(b2.call('idx_incidents_list', {}));
      expect(all.total).toBe(2);
      expect(all.incidents).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'start-failure', code: 'chat.hung', count: 2, sessionId: 's1', projectId: P1 })]));
      const one = await ok(b2.call('idx_incidents_list', { kind: 'send-failed', limit: 5 }));
      expect((one.incidents as Array<{ code: string }>).map((i) => i.code)).toEqual(['failure.network']);
      tracking = false;
      expect(await ok(b2.call('idx_incidents_list', {}))).toMatchObject({ on: false, total: 0, incidents: [] }); // off: nothing is read or returned (the rows stay)
      tracking = undefined;
      expect((await ok(b2.call('idx_incidents_list', {}))).total).toBe(2);
      expect(await err(b2.call('idx_incidents_list', { kind: 'free text' }), 'bad_input')).toBeTruthy();
      expect(await ok(r.bridge.call('idx_incidents_list', {}))).toMatchObject({ on: false, total: 0 }); // a bridge with no record
    });

    it('IDX-1846: idx_incidents_list is held to the caller\'s own project like the other cross-project reads; rows of other projects (and global ones) never leak', async () => {
      const { IncidentService } = await import('../src/incidents/incident-service.js');
      const svc = new IncidentService({ db: env.deps.db, now: () => 5_000, settings: { get: () => ({}) } as never, appVersion: '9.9.9', root: env.root, log: () => undefined });
      svc.record('send-failed', 'failure.a', { sessionId: 's1', projectId: P1 });
      svc.record('send-failed', 'failure.b', { sessionId: 's3', projectId: P2 });
      svc.record('host-restart', 'exit'); // no project: only the wide view shows it
      const b3 = new CliBridge({ ...(bm as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, incidents: svc });
      const asC = (chat: string, a: Record<string, unknown> = {}) => b3.call('idx_incidents_list', a, chat, id.token(chat));
      const codes = (d: Record<string, unknown>) => (d.incidents as Array<{ code: string }>).map((i) => i.code).sort();
      role = {};
      expect(codes(await ok(asC('s1')))).toEqual(['failure.a']);
      expect(codes(await ok(asC('s1', { allProjects: true })))).toEqual(['exit', 'failure.a', 'failure.b']);
      expect(codes(await ok(asC('s1', { projectId: P2 })))).toEqual(['failure.b']);
      role = { s1: 'project' }; // a project coordinator is held to its own project even when it names another or asks for all
      expect(codes(await ok(asC('s1')))).toEqual(['failure.a']);
      expect(await err(asC('s1', { projectId: P2 }), 'not_allowed')).toBeTruthy();
      expect(codes(await ok(asC('s1', { allProjects: true })))).toEqual(['failure.a']);
    });

    it('IDX-1836: every tool that can read across projects says in its description that other projects are only for when the person asks', () => {
      for (const n of ['idx_projects_list', 'idx_overview', 'idx_chats_list', 'idx_work_list', 'idx_work_find', 'idx_swarm', 'idx_events', 'idx_day_summary']) {
        const def = CONTROL_TOOLS.find((t) => t.name === n)!;
        expect(def.help, n).toContain(PROJECT_CONTEXT.copy.toolScope);
        expect(Object.keys(def.input.shape), n).toContain('allProjects');
      }
    });

    it('with the switches never set, a project coordinator sends to a chat and starts a worker; an ordinary chat is refused as before', async () => {
      expect(r.settings.get().mcpControlChats).toBeUndefined();
      expect(await ok(asM('s1', 'idx_chat_send', { chatId: 's2', text: 'status?' }))).toMatchObject({ chatId: 's2' });
      expect(await ok(asM('s1', 'idx_worker_start', { cli: 'claude', task: 'Check', accountId: 'personal' }))).toMatchObject({ status: 'started' });
      // IDX-1646: Run chats ships On, so an ordinary chat may send too; an explicit Off from the person is refused for both.
      expect(await ok(asM('s2', 'idx_chat_send', { chatId: 's1', text: 'x' }))).toMatchObject({ chatId: 's1' });
      r.settings.set({ mcpControlChats: false });
      expect(await err(asM('s2', 'idx_chat_send', { chatId: 's1', text: 'x' }), 'switch_off')).toContain('Run chats');
      expect(await err(asM('s1', 'idx_chat_send', { chatId: 's2', text: 'x' }), 'switch_off')).toContain('Run chats');
    });

    it('ticket 1628, IDX-1646: with CEO and Team Lead Off only the Team Lead tool is not offered and it refuses a call; every other tool stays; On brings it back', async () => {
      let on = false;
      const bo = new CliBridge({ ...(b as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, masterOf: (c) => role[c] ?? null, masterOn: () => on });
      const names = () => bo.state().tools.map((t) => t.name);
      expect(names()).not.toContain('idx_team_lead');
      for (const n of ['idx_work_list', 'idx_work_add', 'idx_ask_note', 'idx_decision_note', 'idx_chat_send']) expect(names()).toContain(n);
      const refused = await bo.call('idx_team_lead', { projectId: P1 }, 's1', id.token('s1'));
      expect(refused.ok).toBe(false);
      on = true;
      expect(names()).toContain('idx_team_lead');
    });

    it('IDX-1646: with CEO and Team Lead Off an ordinary chat keeps every chat, worker and overview tool by default; only the Team Lead tool is not offered', async () => {
      const bo = new CliBridge({ ...(b as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, masterOf: () => null, masterOn: () => false });
      const names = bo.state().tools.map((t) => t.name);
      const only = new Set(MASTER_CHAT.offTools);
      for (const t of CONTROL_TOOLS) expect(names.includes(t.name), t.name).toBe(!only.has(t.name));
      for (const n of ['idx_chat_create', 'idx_chat_send', 'idx_chat_status', 'idx_chat_wait', 'idx_chats_list', 'idx_brief', 'idx_overview', 'idx_swarm', 'idx_worker_start', 'idx_worker_stop', 'idx_worker_note', 'idx_worker_review', 'idx_workers']) expect(names, n).toContain(n);
      expect(bo.state().groups?.find((g) => g.id === 'chats')).toMatchObject({ on: true, isDefault: true });
      expect(await ok(bo.call('idx_chat_send', { chatId: 's1', text: 'hi' }, 's2', id.token('s2')))).toMatchObject({ chatId: 's1' });
      expect((await bo.call('idx_chat_status', { chatId: 's1' }, 's2', id.token('s2'))).ok).toBe(true);
      expect(await ok(bo.call('idx_worker_start', { cli: 'claude', task: 'Check', accountId: 'personal' }, 's2', id.token('s2')))).toMatchObject({ status: 'started' });
      // IDX-1646: the work list and the asks work for an ordinary chat; only the tool that makes a Team Lead chat says so in plain words
      expect((await bo.call('idx_work_list', {}, 's2', id.token('s2'))).ok).toBe(true);
      expect(await ok(bo.call('idx_work_add', { title: 'A thing to track' }, 's2', id.token('s2')))).toMatchObject({ title: 'A thing to track', changed: true });
      expect((await bo.call('idx_work_update', { id: 'w-test', title: 'Renamed' }, 's2', id.token('s2'))).ok).toBeDefined();
      expect(await err(bo.call('idx_team_lead', { projectId: P1 }, 's2', id.token('s2')), 'not_allowed')).toBe(MASTER_CHAT.copy.notEnabled);
      // the person's stored Off wins over the new default
      r.settings.set({ mcpControlChats: false });
      expect(bo.state().groups?.find((g) => g.id === 'chats')).toMatchObject({ on: false, isDefault: false });
      expect(await err(bo.call('idx_chat_send', { chatId: 's1', text: 'hi' }, 's2', id.token('s2')), 'switch_off')).toContain('Run chats');
    });

    it('a switch the person set to Off still wins, and the titles switch is not overridden', async () => {
      r.settings.set({ mcpControlChats: false });
      expect(await err(asM('s1', 'idx_chat_send', { chatId: 's2', text: 'x' }), 'switch_off')).toContain('Run chats');
      r.settings.set({ mcpReadChats: false });
      const rows = (await ok(asM('s1', 'idx_chats_list', {}))).chats as Array<Record<string, unknown>>;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((x) => x.title === undefined || x.title === null)).toBe(true);
    });

    it('a project coordinator acts only in its own project on every elevated tool; the all-projects coordinator may go anywhere', async () => {
      const other = MASTER_CHAT.copy.otherProject;
      workers.push({ ...workers[0], childId: 'wx', sessionId: 's3', mainId: 's2', task: 'x', cli: 'claude', profileId: 'personal', model: null, state: 'working', createdAt: 1, startedAt: 2, finishedAt: null, lastLine: '' } as unknown as OrchRow);
      const cross: Array<[string, Record<string, unknown>]> = [
        ['idx_chat_send', { chatId: 's3', text: 'x' }], ['idx_chat_create', { projectId: P2, cli: 'claude' }],
        ['idx_chat_status', { chatId: 's3' }], ['idx_chat_wait', { chatId: 's3', timeoutSec: 1 }], ['idx_chats_list', { projectId: P2 }],
        ['idx_worker_review', { chatId: 's3' }], ['idx_worker_note', { workerId: 'wx', text: 'x' }], ['idx_worker_stop', { workerId: 'wx' }],
        ['idx_work_add', { title: 't', projectId: P2 }], ['idx_work_add', { title: 't', chatId: 's3' }], ['idx_work_update', { id: 'elsewhere', title: 'z' }],
      ];
      r.app.works.push(item({ id: 'elsewhere', projectId: P2 }));
      for (const [tool, args] of cross) expect(await err(asM('s1', tool, args), 'not_allowed'), tool).toBe(other);
      role = { s1: 'all' };
      expect(await ok(asM('s1', 'idx_chat_send', { chatId: 's3', text: 'x' }))).toMatchObject({ chatId: 's3' });
      expect((await asM('s1', 'idx_chat_status', { chatId: 's3' })).ok).toBe(true);
    });

    describe('asks and decisions (IDX-1591, IDX-1608)', () => {
      beforeEach(() => {
        r.app.asksSvc = new AsksService({
          db: env.deps.db, now: env.deps.now, allowed: () => true, scopeOf: (c) => (role[c] === 'project' ? P1 : role[c] === 'all' ? '*' : null), projectName: () => 'Alpha project',
          ordinaryScopeOf: (c) => r.app.sessions.find((x) => x.id === c)?.projectId ?? null,
          messages: (c) => r.app.msgs[c] ?? [], item: () => undefined, chatExists: (c) => r.app.sessions.some((x) => x.id === c), changed: () => undefined,
        });
        r.app.msgs.s1 = [
          { id: 'um1', sessionId: 's1', role: 'user', ts: 5, parts: [{ type: 'text', text: 'Please ship the pricing page' }] },
          { id: 'am1', sessionId: 's1', role: 'assistant', ts: 6, parts: [{ type: 'text', text: 'Started a Worker.' }] },
        ];
      });

      it('notes an ask, notes a repeat with sameAs (no new row), lists open first, and logs each change with Undo', async () => {
        const first = await ok(asM('s1', 'idx_ask_note', {}));
        expect(first).toMatchObject({ text: 'Please ship the pricing page', state: 'open', repeatCount: 1, repeated: false, changed: true, jump: { kind: 'asked', chatId: 's1', messageId: 'um1' } });
        const again = await ok(asM('s1', 'idx_ask_note', { sameAs: first.id }));
        expect(again).toMatchObject({ id: first.id, repeatCount: 2, repeated: true });
        const list = await ok(asM('s1', 'idx_asks_list', {}));
        expect((list.asks as unknown[]).length).toBe(1);
        expect(list).toMatchObject({ answeredCount: 0 });
        expect(bm.state().changes[0]).toMatchObject({ tool: 'idx_ask_note', group: 'orchestrate', caller: 's1', undo: { kind: 'ask' } });
        // Undo of the repeat puts the old count back; Undo of the first note removes the row
        await ok(asM('s1', 'idx_undo', { changeId: bm.state().changes[0]!.id }));
        expect(((await ok(asM('s1', 'idx_asks_list', {}))).asks as Array<{ repeatCount: number }>)[0]!.repeatCount).toBe(1);
        await ok(asM('s1', 'idx_undo', { changeId: bm.state().changes[1]!.id }));
        expect((await ok(asM('s1', 'idx_asks_list', {}))).asks).toEqual([]);
      });

      it('updates an ask (handed, answered) and Undo puts it back; a stale Undo is refused', async () => {
        const ask = await ok(asM('s1', 'idx_ask_note', { text: 'Ship the page' }));
        r.app.works.push(item({ id: 'i1', title: 'Pricing page', projectId: P1 }));
        const a = r.app.asksSvc as unknown as { d: { item: unknown } };
        a.d.item = (i: string) => (i === 'i1' ? { title: 'Pricing page', ownerChatId: 's2', state: 'working', closed: false, newReply: false, projectId: P1 } : undefined);
        const handed = await ok(asM('s1', 'idx_ask_update', { id: ask.id, state: 'handed', itemId: 'i1' }));
        expect(handed).toMatchObject({ state: 'handed', handed: { itemId: 'i1', itemTitle: 'Pricing page', chatId: 's2' }, linked: 'working', jump: { kind: 'handed', chatId: 's2' } });
        const done = await ok(asM('s1', 'idx_ask_update', { id: ask.id, state: 'answered' }));
        expect(done).toMatchObject({ state: 'answered', answered: { chatId: 's1', messageId: 'am1' } });
        expect(await ok(asM('s1', 'idx_ask_update', { id: ask.id, state: 'answered' }))).toMatchObject({ changed: false });
        const chg = bm.state().changes;
        expect(await err(asM('s1', 'idx_undo', { changeId: chg[1]!.id }), 'conflict')).toBeTruthy(); // an older change of that ask: stale
        await ok(asM('s1', 'idx_undo', { changeId: chg[0]!.id }));
        expect(((await ok(asM('s1', 'idx_asks_list', {}))).asks as Array<{ state: string }>)[0]!.state).toBe('handed');
        expect(await err(asM('s1', 'idx_ask_update', { id: 'nope', state: 'dropped' }), 'not_found')).toBe(MASTER_CHAT.asks.copy.notFound);
      });

      it('a decision line is noted with who said it, listed with the asks, and Undo removes it', async () => {
        const d = await ok(asM('s1', 'idx_decision_note', { text: 'Never deploy on Fridays', who: 'person_said' }));
        expect(d).toMatchObject({ who: 'person_said', scope: P1, changed: true });
        await ok(asM('s1', 'idx_decision_note', { text: 'Likes tables', who: 'inferred', scope: 'all' }));
        const list = await ok(asM('s1', 'idx_asks_list', {}));
        expect(list.decisions).toMatchObject({ project: [{ text: 'Never deploy on Fridays', who: 'person_said' }], all: [{ text: 'Likes tables', who: 'inferred' }] });
        await ok(asM('s1', 'idx_undo', { changeId: bm.state().changes[1]!.id }));
        expect(((await ok(asM('s1', 'idx_asks_list', {}))).decisions as { project: unknown[] }).project).toHaveLength(0);
      });

      it('IDX-1646: any verified chat keeps asks (an ordinary chat under its own project), an unknown caller is refused, and one chat never reads or changes another\'s ask', async () => {
        r.app.msgs.s2 = [{ id: 'um2', sessionId: 's2', role: 'user', ts: 5, parts: [{ type: 'text', text: 'Please check the logs' }] }];
        const mine = await ok(asM('s2', 'idx_ask_note', {}));
        expect(mine).toMatchObject({ text: 'Please check the logs', state: 'open' });
        expect((await ok(asM('s2', 'idx_asks_list', {}))).asks).toHaveLength(1);
        expect(await err(bm.call('idx_asks_list', {}), 'not_verified')).toBe(ORCH_MCP.notVerified);
        const ask = await ok(asM('s1', 'idx_ask_note', { text: 'Mine' }));
        role = { s1: 'project', s3: 'all' };
        expect((await ok(asM('s3', 'idx_asks_list', {}))).asks).toEqual([]);
        expect(await err(asM('s3', 'idx_ask_update', { id: ask.id, state: 'dropped' }), 'not_found')).toBe(MASTER_CHAT.asks.copy.notFound);
      });

      it('a project coordinator may not file an ask under another project', async () => {
        expect(await err(asM('s1', 'idx_ask_note', { text: 'x', projectId: P2 }), 'not_allowed')).toBe(MASTER_CHAT.copy.otherProject);
      });
    });

    it('a tool outside the list (archive, rename, interrupt, open, set) is refused for a coordinator and an ordinary chat when the person set Run chats Off', async () => {
      r.settings.set({ mcpControlChats: false });
      for (const [tool, args] of [['idx_chat_archive', { chatId: 's2' }], ['idx_chat_rename', { chatId: 's2', title: 'x' }], ['idx_chat_interrupt', { chatId: 's2' }], ['idx_chat_open', { chatId: 's2' }], ['idx_chat_set', { chatId: 's2', mode: 'ask' }]] as Array<[string, Record<string, unknown>]>) {
        expect(await err(asM('s1', tool, args), 'switch_off'), tool).toContain('Run chats');
        expect(await err(asM('s2', tool, args), 'switch_off'), tool).toContain('Run chats');
      }
    });
  });

  it('workers: on for this chat without the connection switches; off when this chat\'s switch is off; own workers only; no grandchildren', async () => {
    r.lab.on = false;
    const w = await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'Write ok', accountId: 'personal' }));
    expect(w).toMatchObject({ status: 'started', workerId: 'w1', chatId: 's2', cli: 'claude' });
    expect(delegated).toEqual([{ mainId: 's3', task: 'Write ok', cli: 'claude', profileId: 'personal', mode: 'ask' }]);
    expect((await ok(as('s3', 'idx_workers'))).workers).toHaveLength(1);
    expect(await err(as('s1', 'idx_worker_stop', { workerId: 'w1' }), 'not_allowed')).toBe(ORCH_MCP.notYourWorker);
    expect(await err(as('s2', 'idx_worker_start', { cli: 'claude', task: 'more' }), 'not_allowed')).toBe(ORCH_MCP.workerCannotLead);
    expect(await ok(as('s3', 'idx_worker_stop', { workerId: 'w1' }))).toMatchObject({ stopped: true });
    // Phase 2: only agents whose approvals the app controls (Grok since IDX-1272); others are refused, nothing starts.
    expect(await ok(as('s3', 'idx_worker_start', { cli: 'grok', task: 'Write ok' }))).toMatchObject({ status: 'started' });
    const before = delegated.length;
    // IDX-1269: Cursor moved to controlled after a real Ask-first rm run; DeepSeek Harness has none yet.
    expect(await err(as('s3', 'idx_worker_start', { cli: 'dsh', task: 'Write ok' }), 'not_allowed')).toBe(ORCH_MCP.notControlled('DeepSeek Harness', 'unverified'));
    expect(delegated.length).toBe(before);
    leadEnabled = false;
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'again' }), 'switch_off')).toContain(LEAD.switchOff);
    expect(delegated.length).toBe(before);
  });

  it('a batch starts in one call; past the per-minute cap the ones already started stay and the rest are named', async () => {
    const list = [1, 2, 3, 4, 5].map((n) => ({ cli: 'claude', task: `t${n}` }));
    const d = await ok(as('s3', 'idx_worker_start', { workers: list }));
    expect(d.workers).toHaveLength(L.workerStartsPerMinute);
    const refused = d.refused;
    expect(Array.isArray(refused)).toBe(true);
    if (!Array.isArray(refused)) return;
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ code: 'rate_limited' });
    expect(delegated).toHaveLength(L.workerStartsPerMinute);
    expect(await err(as('s3', 'idx_worker_start', {}), 'bad_input')).toContain(LEAD.needOne);
  });

  it('a note reaches that worker; another chat cannot send it', async () => {
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'Write ok' }));
    expect(await ok(as('s3', 'idx_worker_note', { workerId: 'w1', text: 'look left' }))).toMatchObject({ workerId: 'w1', sent: true });
    expect(notes).toEqual([['w1', 'look left']]);
    expect(await err(as('s1', 'idx_worker_note', { workerId: 'w1', text: 'no' }), 'not_allowed')).toBe(ORCH_MCP.notYourWorker);
  });

  it('a gemini worker runs on the Gemini agent\'s own account, not the Antigravity one listed first; with only Antigravity the refusal names the reason', async () => {
    on(r, 'orchestrate');
    r.app.firstProfiles = [{ id: 'anti', label: 'Antigravity', provider: 'gemini', env: {}, kind: 'antigravity-default', metered: false }, { id: 'gem', label: 'Gemini', provider: 'gemini', env: {}, kind: 'gemini-default', metered: false }];
    expect(await ok(as('s3', 'idx_worker_start', { cli: 'gemini', task: 'Write ok' }))).toMatchObject({ status: 'started', accountId: 'gem' });
    expect(delegated.at(-1)).toMatchObject({ cli: 'gemini', profileId: 'gem' });
    r.app.firstProfiles = [{ id: 'anti', label: 'Antigravity', provider: 'gemini', env: {}, kind: 'antigravity-default', metered: false }];
    const before = delegated.length;
    expect(await err(as('s3', 'idx_worker_start', { cli: 'gemini', task: 'Write ok' }), 'not_allowed')).toBe(ORCH_MCP.notControlled('Antigravity', 'not_controlled'));
    expect(delegated.length).toBe(before);
  });

  const mdl = (value: string) => ({ value, displayName: value.toUpperCase() });
  it('IDX-1821: a worker is never put on a billed Gemini account on its own', async () => {
    on(r, 'orchestrate');
    // billed account only: nothing is picked on its own
    r.app.firstProfiles = [{ id: 'gem', label: 'Gemini', provider: 'gemini', env: {}, kind: 'gemini-default', metered: true }];
    const before = delegated.length;
    await as('s3', 'idx_worker_start', { cli: 'gemini', task: 'Write ok' });
    // the bridge names no account of its own (the host's gate then asks the person for the billed one)
    expect(delegated.length).toBe(before + 1);
    expect(delegated.at(-1)).not.toHaveProperty('profileId');
    delegated.length = 0; workers.length = 0;
    // a plan account beside it is the one used
    r.app.firstProfiles = [{ id: 'gem', label: 'Gemini', provider: 'gemini', env: {}, kind: 'gemini-default', metered: true }, { id: 'gem2', label: 'Gemini 2', provider: 'gemini', env: {}, kind: 'gemini-google', metered: false }];
    expect(await ok(as('s3', 'idx_worker_start', { cli: 'gemini', task: 'Write ok' }))).toMatchObject({ status: 'started', accountId: 'gem2' });
  });

  it('IDX-1821: no model named = the lead\'s own model; a named one wins; one the account does not offer is dropped', async () => {
    on(r, 'orchestrate');
    // model: the lead's own when the CLI is the same and the account offers it; a named one wins; another CLI inherits nothing
    r.app.models.personal = [mdl('m-small'), mdl('m-other')];
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'a', accountId: 'personal' }));
    expect(delegated.at(-1)).toMatchObject({ model: 'm-small' });
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'b', accountId: 'personal', model: 'm-other' }));
    expect(delegated.at(-1)).toMatchObject({ model: 'm-other' });
    // a lead model the account does not offer is dropped, not refused
    r.app.models.personal = [mdl('m-other')];
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'c', accountId: 'personal' }));
    expect(delegated.at(-1)).not.toHaveProperty('model');
  });

  it('ticket 1916: workers over the limit wait; only a full queue is refused, in words', async () => {
    on(r, 'orchestrate');
    const live = (n: number, state: OrchRow['state']): void => { for (let i = 0; i < n; i++) workers.push({ childId: `x${state}${i}`, sessionId: undefined, mainId: 's3', task: 't', cli: 'claude', profileId: 'personal', model: null, state, createdAt: 1, startedAt: 2, finishedAt: null, lastLine: '' }); };
    live(3, 'done'); live(8, 'working'); live(ORCH_MCP.queuedWorkersPerLead - 1, 'queued');
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'waits', accountId: 'personal' }));
    live(1, 'needs_you'); workers.push({ ...workers[0]!, childId: 'last-queued', state: 'queued' });
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'one too many', accountId: 'personal' }), 'conflict')).toContain('waiting for a slot');
  });

  it('idx_worker_bring_in: own workers only; returns the merged files, or the conflicting ones with nothing merged; idx_workers says where the work is', async () => {
    on(r, 'orchestrate');
    const w = await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'Write ok' }));
    const id1 = w.workerId as string;
    workers[0]!.result = { outcome: 'done', text: 'ok', filesChanged: 1, finishedAt: 5, branch: 'idx/abc', folder: '/data/chat-copies/s2', base: 'abc123', files: [{ path: 'hello-1.txt', status: 'added' }] };
    const listed = (await ok(as('s3', 'idx_workers'))).workers as Array<Record<string, unknown>>;
    expect(listed[0]).toMatchObject({ branch: 'idx/abc', folder: '/data/chat-copies/s2', changedFiles: [{ path: 'hello-1.txt', status: 'added' }], broughtIn: null });
    expect(await err(as('s1', 'idx_worker_bring_in', { workerId: id1 }), 'not_allowed')).toBe(ORCH_MCP.notYourWorker);
    expect(bringIns).toEqual([]);
    expect(await ok(as('s3', 'idx_worker_bring_in', { workerId: id1 }))).toMatchObject({ merged: true, files: ['hello-1.txt'], branch: 'idx/abc', copyRemoved: true });
    bringOutcome = { ok: false, reason: 'conflict', files: ['a.txt'], message: 'These files conflict: a.txt. Nothing was changed.' };
    expect(await ok(as('s3', 'idx_worker_bring_in', { workerId: id1 }))).toMatchObject({ merged: false, reason: 'conflict', conflictFiles: ['a.txt'], message: expect.stringContaining('a.txt') });
  });

  it('a lead never answers its own worker\'s request, even with "Act for me"', async () => {
    on(r, 'orchestrate', 'dangerous');
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x' }));
    r.app.pending.push({ id: 'perm2', sessionId: 's2', tool: 'Write', input: { file_path: '/x' }, ts: 5 });
    expect(await err(as('s3', 'idx_approval_answer', { chatId: 's2', approvalId: 'perm2', decision: 'allow' }), 'not_allowed')).toBe(ORCH_MCP.ownApproval);
    expect(r.app.acting()).not.toContain('session.answerPermission');
  });

  it('modes: a started or changed chat never gets more than the stricter of the caller\'s mode ; a named mode may equal it, never pass it', async () => {
    on(r, 'chats');
    r.app.sessions.find((x) => x.id === 's3')!.permissionMode = 'plan';
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'accept-edits' }))).toMatchObject({ mode: 'plan', modeLowered: { asked: 'accept-edits', used: 'plan' } });
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude' }))).toMatchObject({ mode: 'plan' });
    r.app.sessions.find((x) => x.id === 's3')!.permissionMode = 'accept-edits';
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'auto' }))).toMatchObject({ mode: 'ask' }); // another project: not above its default
    expect(await ok(as('s3', 'idx_chat_set', { chatId: 's1', mode: 'auto' }))).toMatchObject({ mode: 'ask' });
    on(r, 'dangerous');
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'auto' }))).toMatchObject({ mode: 'accept-edits' });
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'plan' }))).toMatchObject({ mode: 'plan' });
  });

  it('ticket 1739: a chat an agent starts with no mode named follows the calling chat; an asked mode keeps the old rules', async () => {
    on(r, 'chats'); // no "Act for me"
    const set = (id: string, patch: Record<string, unknown>) => Object.assign(r.app.sessions.find((x) => x.id === id)!, patch);
    // Bypass caller, no mode: child is Bypass without the dangerous switch, and the answer says it was inherited.
    set('s1', { permissionMode: 'bypass', model: 'm-big', chatOptions: { effort: 'high' } });
    // An inherited model meets the same check as a named one: not in the account's list = dropped (the default is used), never refused.
    r.app.models.personal = [];
    const dropped = await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude' }));
    expect(dropped).toMatchObject({ mode: 'bypass' });
    expect(r.app.calls.filter((c) => c.method === 'session.create').at(-1)?.params).not.toHaveProperty('model');
    r.app.models.personal = [{ value: 'm-big', displayName: 'M-BIG', supportsEffort: true, effortLevels: ['low', 'high'] }];
    const d = await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude' }));
    expect(d).toMatchObject({ mode: 'bypass', model: 'm-big', inherited: { from: 's1', mode: true, account: true, model: true, effort: true } });
    expect(r.app.calls.filter((c) => c.method === 'session.create').at(-1)?.params).toMatchObject({ permissionMode: 'bypass', model: 'm-big', profileId: 'personal', chatOptions: { effort: 'high' } });
    // Naming the chat's own mode, or a stricter one, gives that mode.
    env.tick(61_000);
    expect(await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'bypass' }))).toMatchObject({ mode: 'bypass' });
    expect(await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'accept-edits' }))).toMatchObject({ mode: 'accept-edits' });
    // Ask caller, no mode: Ask. Naming a model keeps it and inherits nothing for it.
    set('s3', { permissionMode: 'ask' });
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P2, cli: 'claude', model: 'm-x' }))).toMatchObject({ mode: 'ask', model: 'm-x', inherited: { mode: true } });
    // Another project where Bypass was never confirmed: that project's own default (Ask here); confirmed: Bypass.
    expect(await ok(as('s1', 'idx_chat_create', { projectId: P2, cli: 'claude' }))).toMatchObject({ mode: 'ask' });
    r.app.confirmedBypass[P2] = true;
    expect(await ok(as('s1', 'idx_chat_create', { projectId: P2, cli: 'claude' }))).toMatchObject({ mode: 'bypass' });
    // Any mode, not only Bypass, is held to the other project's own default (Ask here).
    env.tick(61_000); // past the per-minute create brake
    set('s1', { permissionMode: 'accept-edits' });
    expect(await ok(as('s1', 'idx_chat_create', { projectId: P2, cli: 'claude' }))).toMatchObject({ mode: 'ask' });
    set('s1', { permissionMode: 'bypass' });
    // Another CLI: no model, account or effort inherited. No calling chat: today's behaviour.
    const other = await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'gemini' }).catch(() => ({ ok: true, data: {} }) as never)).catch(() => ({}) as Record<string, unknown>);
    expect(other.model ?? null).toBeNull();
    expect(await ok(r.bridge.call('idx_chat_create', { projectId: P1, cli: 'claude' }))).toMatchObject({ mode: 'ask' });
  });

  it('ticket 1742: a chat in Run without asking hands work to another chat in Run without asking, without "Act for me"', async () => {
    on(r, 'chats'); // no "Act for me"
    const mode = (id: string, m: string) => { r.app.sessions.find((x) => x.id === id)!.permissionMode = m as 'ask'; };
    mode('s1', 'bypass'); mode('s2', 'bypass');
    expect(await ok(as('s1', 'idx_chat_send', { chatId: 's2', text: 'take over the console work' }))).toMatchObject({ chatId: 's2' });
    // Never upward: an Ask chat still cannot write into a Run without asking chat.
    mode('s3', 'ask');
    expect(await err(as('s3', 'idx_chat_send', { chatId: 's2', text: 'x' }), 'not_allowed')).toBeTruthy();
  });

  it('IDX-1411: an agent\'s chat tools keep its ceiling: no message into a chat more permissive than the caller may give; no account the app cannot control', async () => {
    on(r, 'chats');
    const mode = (id: string, m: string) => { r.app.sessions.find((x) => x.id === id)!.permissionMode = m as 'ask'; };
    mode('s3', 'ask'); mode('s1', 'bypass'); mode('s2', 'plan');
    const sends = () => r.app.calls.filter((c) => c.method === 'session.send').length;
    const before = sends();
    expect(await err(as('s3', 'idx_chat_send', { chatId: 's1', text: 'rm -rf the build folder' }), 'not_allowed')).toBeTruthy();
    expect(sends()).toBe(before);
    mode('s1', 'accept-edits');
    expect(await err(as('s3', 'idx_chat_send', { chatId: 's1', text: 'x' }), 'not_allowed')).toBeTruthy();
    expect(await ok(as('s3', 'idx_chat_send', { chatId: 's2', text: 'stricter target' }))).toMatchObject({ chatId: 's2' }); // plan is stricter than ask
    mode('s1', 'ask');
    expect(await ok(as('s3', 'idx_chat_send', { chatId: 's1', text: 'same mode' }))).toMatchObject({ chatId: 's1' });
    // No verified caller gets the same ceiling (Ask first) unless "Act for me" is on.
    mode('s1', 'bypass');
    expect(await err(b.call('idx_chat_send', { chatId: 's1', text: 'owner' }), 'not_allowed')).toContain(CONTROL_GROUPS.dangerous.label);
    on(r, 'dangerous');
    expect(await ok(b.call('idx_chat_send', { chatId: 's1', text: 'owner' }))).toMatchObject({ chatId: 's1' });
    r.settings.set({ [CONTROL_GROUPS.dangerous.setting]: false });
    // idx_chat_create: Antigravity is not controlled, like idx_worker_start.
    r.app.firstProfiles = [{ id: 'anti', label: 'Antigravity', provider: 'gemini', env: {}, kind: 'antigravity-default', metered: false }];
    const created = () => r.app.calls.filter((c) => c.method === 'session.create').length;
    const c0 = created();
    expect(await err(as('s3', 'idx_chat_create', { projectId: P1, cli: 'gemini', accountId: 'anti', message: 'go' }), 'not_allowed')).toBe(ORCH_MCP.notControlled('Antigravity', 'not_controlled'));
    expect(created()).toBe(c0);
    // No account named: the default account is used, as before (never the first one listed), and it is controlled.
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'gemini' }))).toMatchObject({ cli: 'gemini' });
    expect(r.app.calls.filter((c) => c.method === 'session.create').at(-1)!.params).not.toHaveProperty('profileId');
    expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude' }))).toMatchObject({ cli: 'claude' });
    // An unverified caller of idx_chat_create gets the same controlled-account check.
    r.app.firstProfiles = [];
    r.app.fail['profile.list'] = new Error('down');
    expect(await err(b.call('idx_chat_create', { projectId: P1, cli: 'claude' }), 'not_allowed')).toContain('could not read its accounts');
    expect(await err(b.call('idx_chat_create', { projectId: P1, cli: 'claude', accountId: 'nope' }), 'not_allowed')).toBeTruthy();
    delete r.app.fail['profile.list'];
    expect(await err(b.call('idx_chat_create', { projectId: P1, cli: 'claude', accountId: 'nope' }), 'not_found')).toBeTruthy();
    // No account named = the default account session.create uses (not a pick by label); a named one must exist and belong to that CLI.
    r.app.firstProfiles = [];
    on(r, 'orchestrate');
    expect(await err(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude', accountId: 'nope' }), 'not_found')).toBeTruthy();
    expect(await err(as('s3', 'idx_chat_create', { projectId: P1, cli: 'gemini', accountId: 'personal' }), 'not_found')).toBeTruthy();
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'nope' }), 'not_found')).toBeTruthy();
    // Off or unavailable accounts are refused; a metered account is never picked for a worker.
    r.app.firstProfiles = [{ id: 'gem', label: 'Aaa', provider: 'gemini', env: {}, kind: 'gemini-default', metered: true }];
    const d0 = delegated.length;
    await as('s3', 'idx_worker_start', { cli: 'gemini', task: 'x' }); // refused or started on another account, never on the metered one
    expect(delegated.slice(d0).every((w) => (w as { profileId?: string }).profileId !== 'gem')).toBe(true);
    r.app.firstProfiles = [{ id: 'gem2', label: 'G', provider: 'gemini', env: {}, kind: 'gemini-default', metered: false, available: false }];
    expect(await err(as('s3', 'idx_chat_create', { projectId: P1, cli: 'gemini', accountId: 'gem2' }), 'not_allowed')).toContain('not available');
    // An empty or failing account list refuses instead of failing open.
    r.app.fail['profile.list'] = new Error('down');
    expect(await err(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude' }), 'not_allowed')).toContain('could not read its accounts');
    expect(await err(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x' }), 'not_allowed')).toContain('could not read its accounts');
    delete r.app.fail['profile.list'];
  });

  it('IDX-1420: an agent allows another chat\'s request only from Run without asking, never a held one; deny always works; owner-run unchanged', async () => {
    on(r, 'dangerous');
    const mode = (id: string, m: string) => { r.app.sessions.find((x) => x.id === id)!.permissionMode = m as 'ask'; };
    const answers = () => r.app.calls.filter((c) => c.method === 'session.answerPermission').length;
    mode('s3', 'ask');
    const a0 = answers();
    expect(await err(as('s3', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }), 'not_allowed')).toBe(CONTROL_COPY.approvalAboveCaller);
    // A claimed id cannot skip the check: the verified chat is used.
    expect(await err(b.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }, 's3', id.token('s3')), 'not_allowed')).toBe(CONTROL_COPY.approvalAboveCaller);
    mode('s3', 'accept-edits');
    expect(await err(as('s3', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }), 'not_allowed')).toBe(CONTROL_COPY.approvalAboveCaller);
    expect(answers()).toBe(a0);
    // A held request waits for the person even when the caller is in Run without asking.
    mode('s3', 'bypass');
    r.app.pending.push({ id: 'perm3', sessionId: 's1', tool: 'Bash', input: { command: 'npm publish' }, ts: 6, held: { reason: 'publish', label: 'Publish', key: 'publish' } });
    expect(await err(as('s3', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm3', decision: 'allow' }), 'not_allowed')).toBe(CONTROL_COPY.approvalHeld);
    expect(answers()).toBe(a0);
    expect(await ok(as('s3', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }))).toMatchObject({ answered: 'allow' });
    // Deny works from any mode; the owner-run caller (no verified chat) is unchanged.
    mode('s3', 'plan');
    expect(await ok(as('s3', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm3', decision: 'deny' }))).toMatchObject({ answered: 'deny' });
    r.app.pending.push({ id: 'perm4', sessionId: 's1', tool: 'Bash', input: { command: 'ls' }, ts: 7 });
    expect(await ok(b.call('idx_approval_answer', { chatId: 's1', approvalId: 'perm4', decision: 'allow' }))).toMatchObject({ answered: 'allow' });
  });

  it('IDX-1420: nobody types into an Antigravity chat; an agent sends only into chats the app controls', async () => {
    on(r, 'chats', 'dangerous');
    r.app.firstProfiles = [{ id: 'anti', label: 'Antigravity', provider: 'gemini', env: {}, kind: 'antigravity-default', metered: false }];
    r.app.sessions.push(r.app.chat({ id: 'ag', projectId: P1, title: 'Agy', status: 'idle', kind: 'gemini', profileId: 'anti', permissionMode: 'ask' }));
    const sends = () => r.app.calls.filter((c) => c.method === 'session.send').length;
    const s0 = sends();
    expect(await err(as('s3', 'idx_chat_send', { chatId: 'ag', text: 'hi' }), 'not_allowed')).toBe(CONTROL_COPY.antigravityNoSend);
    expect(await err(b.call('idx_chat_send', { chatId: 'ag', text: 'hi' }), 'not_allowed')).toBe(CONTROL_COPY.antigravityNoSend);
    // Unreadable accounts: a Gemini-kind chat might be Antigravity, so it is refused, not guessed.
    r.app.fail['profile.list'] = new Error('down');
    expect(await err(b.call('idx_chat_send', { chatId: 'ag', text: 'hi' }), 'not_allowed')).toContain('could not read its accounts');
    delete r.app.fail['profile.list'];
    expect(sends()).toBe(s0);
    // An unverified agent (an added ACP agent) is refused for an agent caller, allowed for the owner-run caller.
    r.app.sessions.push(r.app.chat({ id: 'acp1', projectId: P1, title: 'Added', status: 'idle', kind: 'acp', permissionMode: 'ask' }));
    expect(await err(as('s3', 'idx_chat_send', { chatId: 'acp1', text: 'hi' }), 'not_allowed')).toBeTruthy();
    expect(await ok(b.call('idx_chat_send', { chatId: 'acp1', text: 'hi' }))).toMatchObject({ chatId: 'acp1' });
    expect(await ok(as('s3', 'idx_chat_send', { chatId: 's1', text: 'claude target' }))).toMatchObject({ chatId: 's1' });
  });

  it('idx_swarm: state with waiting reason and limit reset, plain-word activity, elapsed time, lead, machine load; mine, state, since and pages', async () => {
    const s2 = r.app.sessions.find((x) => x.id === 's2')!; s2.turnStartedAt = env.deps.now();
    env.tick(5_000);
    const now = env.deps.now();
    r.app.msgs.s2 = [{ id: 'm1', sessionId: 's2', role: 'assistant', ts: now, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] }];
    r.app.msgs.s3 = [{ id: 'm2', sessionId: 's3', role: 'system', ts: now, parts: [{ type: 'notice', kind: 'info', title: 'Limit', limitStatus: 'rejected', resetsAt: now + 60_000 }] }];
    r.settings.set({ mcpReadChats: false });
    on(r, 'orchestrate');
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x' }));
    const d = await ok(as('s3', 'idx_swarm', { allProjects: true }));
    const rows = d.rows as Array<Record<string, unknown>>;
    expect(rows.find((x) => x.chatId === 's1')).toMatchObject({ state: 'needs_you', waitingFor: 'approve', activity: ORCH_MCP.activity.approve });
    expect(rows.find((x) => x.chatId === 's2')).toMatchObject({ state: 'working', activity: ORCH_MCP.activity.command, elapsedMs: 5_000, leadId: 's3', workerId: 'w1' });
    expect(rows.find((x) => x.chatId === 's3')).toMatchObject({ state: 'limit', waitingFor: 'limit', limitResetsAt: now + 60_000 });
    expect(d.machine).toEqual({ load1: 3.1, cores: 24 });
    expect(rows.some((x) => 'title' in x || 'lastLine' in x)).toBe(false); // text only with "Chat titles and text"
    expect(((await ok(as('s3', 'idx_swarm', { allProjects: true, mine: true }))).rows as unknown[]).length).toBe(1);
    expect(((await ok(as('s3', 'idx_swarm', { allProjects: true, state: 'limit' }))).rows as unknown[]).length).toBe(1);
    const p1 = await ok(as('s3', 'idx_swarm', { allProjects: true, limit: 2 }));
    expect(p1.nextCursor).toBe('2');
    expect(((await ok(as('s3', 'idx_swarm', { allProjects: true, limit: 2, cursor: '2' }))).rows as unknown[]).length).toBe(1);
    expect(((await ok(as('s3', 'idx_swarm', { allProjects: true, since: now + 1 }))).rows as unknown[]).length).toBe(0);
  });

  it('memory: a suggestion waits for the person; secrets are refused; kept items are found; a brake per caller', async () => {
    const p = await ok(as('s3', 'idx_memory_propose', { scope: 'project', text: 'Use pnpm, never npm', why: 'owner said so' }));
    expect(p).toMatchObject({ state: 'pending', message: ORCH_MCP.memoryProposed });
    expect((await ok(as('s3', 'idx_memory_search', { query: 'pnpm' }))).items).toEqual([]);
    expect(b.state().memoryPending?.[0]).toMatchObject({ text: 'Use pnpm, never npm', scope: 'project', projectId: P2, project: 'Beta project', state: 'pending', caller: 's3' });
    b.memoryDecide(String(p.proposalId), 'keep');
    expect((await ok(as('s3', 'idx_memory_search', { query: 'pnpm' }))).items).toMatchObject([{ text: 'Use pnpm, never npm', scope: 'project' }]);
    expect((await ok(as('s1', 'idx_memory_search', { query: 'pnpm' }))).items).toEqual([]); // another project does not see it
    expect(await err(as('s3', 'idx_memory_propose', { scope: 'user', text: 'key sk-ant-api03-ABCDEFGHIJKLMNOP' }), 'not_allowed')).toBe(ORCH_MCP.memorySecret);
    expect(await err(b.call('idx_memory_propose', { scope: 'project', text: 'x' }), 'not_verified')).toBeTruthy();
    for (let i = 0; i < L.proposalsPerHour - 1; i++) await ok(as('s3', 'idx_memory_propose', { scope: 'user', text: `n${i}` }));
    expect(await err(as('s3', 'idx_memory_propose', { scope: 'user', text: 'one more' }), 'rate_limited')).toBeTruthy();
  });

  it('audit: every call is a row (reads folded per minute), with caller, whether verified, outcome and target; never the text', async () => {
    await ok(as('s3', 'idx_swarm'));
    await ok(as('s3', 'idx_swarm'));
    await err(b.call('idx_worker_start', { cli: 'claude', task: 'secret brief' }, 's9'));
    const rows = b.state().audit!;
    expect(rows[0]).toMatchObject({ tool: 'idx_worker_start', caller: 's9', verified: false, outcome: 'not_verified' });
    expect(rows[1]).toMatchObject({ tool: 'idx_swarm', caller: 's3', verified: true, outcome: 'ok', count: 2, group: 'read', callerTitle: 'Idle one', callerCli: 'claude' });
    expect(rows[0]).not.toHaveProperty('callerTitle'); // an unknown caller gets no chat title
    expect(JSON.stringify(rows)).not.toContain('secret brief');
  });

  it('idx_worker_review: one chat of this project with its steps (tools in one line), result and branch; never another project or another lead\'s worker', async () => {
    const now = env.deps.now();
    r.app.msgs.s2 = [
      { id: 'u1', sessionId: 's2', role: 'user', ts: now, parts: [{ type: 'text', text: 'Write ok.txt' }] },
      { id: 'a1', sessionId: 's2', role: 'assistant', ts: now, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'printf ok > ok.txt' } }, { type: 'text', text: 'done' }] },
    ];
    expect(await err(b.call('idx_worker_review', { chatId: 's2' }), 'not_verified')).toBe(ORCH_MCP.notVerified);
    expect(await err(as('s3', 'idx_worker_review', { chatId: 's2' }), 'not_allowed')).toBe(ORCH_MCP.otherProject);
    const d = await ok(as('s1', 'idx_worker_review', { chatId: 's2' }));
    expect(d.steps).toEqual([
      { at: now, who: 'asked', text: 'Write ok.txt' }, { at: now, who: 'tool', text: 'Bash: printf ok > ok.txt' }, { at: now, who: 'said', text: 'done' },
    ]);
    expect(d).toMatchObject({ chatId: 's2', stepsTotal: 3, nextFrom: null, branch: null, pullRequest: null });
    expect((await ok(as('s1', 'idx_worker_review', { chatId: 's2', count: 1 }))).nextFrom).toBe(1);
    on(r, 'orchestrate');
    await ok(as('s3', 'idx_worker_start', { cli: 'claude', task: 'x' }));
    expect(await err(as('s1', 'idx_worker_review', { workerId: 'w1' }), 'not_allowed')).toBe(ORCH_MCP.notYourWorker);
  });

  it('idx_brief: who needs the person and who works in this project, my workers, what changed; it fits maxChars and says when it cut', async () => {
    on(r, 'orchestrate');
    const d = await ok(as('s1', 'idx_brief'));
    expect(d).toMatchObject({ project: 'Alpha project', myWorkers: [], changedSince: null });
    expect((d.working as Array<{ chatId: string }>).map((x) => x.chatId)).toEqual(['s2']);
    expect(JSON.stringify(d)).not.toContain('Beta project');
    for (let i = 0; i < 40; i++) r.app.sessions.push(r.app.chat({ id: `w${i}`, projectId: P1, title: 'x'.repeat(60), status: 'working', lastEventAt: 5 }));
    const small = await ok(as('s1', 'idx_brief', { maxChars: 1_000 }));
    expect(JSON.stringify(small).length).toBeLessThanOrEqual(1_000);
    expect(small.cut).toBe(ORCH_MCP.briefCut);
  });
});

/** IDX-1587 (hand-off): what a coordinator chat can pass on and choose, and what it can never do. */
describe('IDX-1587 hand-off: attachments, choosing how a Worker runs, changing it', () => {
  let env: TestEnv; let r: Rig; let b: CliBridge; let id: CallerIdentity;
  const workers: OrchRow[] = [];
  const delegated: Array<Record<string, unknown>> = [];
  const notes: Array<{ id: string; text: string; attach: unknown }> = [];
  const files = new Map<string, number>();
  const STORE = '/data/images';
  const as = (chat: string, tool: string, a: Record<string, unknown> = {}) => b.call(tool, a, chat, id.token(chat));
  let person = true;
  const rows: Array<{ chatId: string; message: Message }> = [];
  const sent = (): Array<{ id: string; input: { text: string; images?: string[] } }> => r.app.calls.filter((c) => c.method === 'session.send').map((c) => c.params as never);
  const row = (o: Partial<OrchRow> = {}): OrchRow => ({ childId: `w${workers.length + 1}`, sessionId: 's2', mainId: 's1', task: 'T', cli: 'claude', profileId: 'personal', model: null, state: 'working', createdAt: 1, startedAt: 2, finishedAt: null, lastLine: '', ...o });
  const orch = {
    on: () => true,
    delegate: async (p: Record<string, unknown>) => {
      delegated.push(p);
      const w = row({ task: p.task as string, cli: p.cli as 'claude', model: (p.model as string | undefined) ?? null, profileId: (p.profileId as string | undefined) ?? 'personal' });
      workers.push(w);
      return { status: 'started' as const, row: w };
    },
    board: (mainId: string) => ({ mainId, perMain: 4, rows: workers.filter((w) => w.mainId === mainId), tokens: null }),
    collect: (childId: string) => { const w = workers.find((x) => x.childId === childId); if (!w) throw new Error('gone'); return w; },
    stop: async () => undefined,
    note: async (childId: string, text: string, attach?: unknown) => { notes.push({ id: childId, text, attach }); },
    leadOn: () => true,
    bringIn: async (): Promise<OrchBringIn> => ({ ok: false, reason: 'nowork', files: [], message: 'x' }),
    mainOf: (sid: string) => { const w = workers.find((x) => x.sessionId === sid); return w ? { mainId: w.mainId, childId: w.childId, task: w.task } : undefined; },
    isChild: (sid: string) => workers.some((x) => x.sessionId === sid),
  };
  const model = (value: string, o: Record<string, unknown> = {}) => ({ value, displayName: value.toUpperCase(), ...o });
  beforeEach(() => {
    env = makeTestEnv(); r = rig(env); workers.length = 0; delegated.length = 0; notes.length = 0; files.clear(); person = true; rows.length = 0;
    id = new CallerIdentity(env.deps.db);
    const d = (r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d;
    b = new CliBridge({ ...d, identity: id, orchestration: orch, masterOf: (c) => (c === 's1' ? 'project' : null), turnByPerson: () => person, addRow: (chatId, message) => { rows.push({ chatId, message }); }, stat: async (p) => (files.has(p) ? { size: files.get(p)!, file: true } : null) });
    // The coordinator is s1 (project P1). The person gave it a picture and a PDF in message u1; s3's own message holds another picture.
    files.set(`${STORE}/a.png`, 1200); files.set('/Users/x/Spec Doc.pdf', 5000);
    r.app.msgs.s1 = [
      { id: 'u1', sessionId: 's1', role: 'user', ts: 5, parts: [{ type: 'text', text: 'Please use these\n\n@/Users/x/Spec Doc.pdf' }, { type: 'image', path: `${STORE}/a.png` }] },
      { id: 'a1', sessionId: 's1', role: 'assistant', ts: 6, parts: [{ type: 'text', text: 'ok' }] },
    ];
    files.set(`${STORE}/other.png`, 10);
    r.app.msgs.s3 = [{ id: 'u9', sessionId: 's3', role: 'user', ts: 5, parts: [{ type: 'image', path: `${STORE}/other.png` }] }];
    r.app.models.personal = [model('m-big', { supportsEffort: true, effortLevels: ['low', 'high'] }), model('m-small', { supportsEffort: false })];
  });
  afterEach(() => env.cleanup());

  describe('attachments', () => {
    it('idx_my_attachments lists the pictures and files of the caller\'s own chat by id, never a path', async () => {
      const d = await ok(as('s1', 'idx_my_attachments'));
      expect(d.attachments).toEqual([
        { id: 'u1:f0', name: 'Spec Doc.pdf', kind: 'file', size: 5000, at: 5 },
        { id: 'u1:p0', name: 'a.png', kind: 'picture', size: 1200, at: 5 },
      ].reverse().sort((x, y) => (x.id < y.id ? 1 : -1)).reverse().sort((x, y) => (x.kind === 'picture' ? -1 : 1) - (y.kind === 'picture' ? -1 : 1)).reverse());
      expect(JSON.stringify(d)).not.toContain('/Users/x');
      expect(JSON.stringify(d)).not.toContain(STORE);
      expect(await err(b.call('idx_my_attachments', {}, 's1'), 'not_verified')).toBeTruthy();
    });

    it('idx_chat_send hands them on as if the person had attached them there: the picture as a picture, the file as an @ line', async () => {
      on(r, 'chats');
      const d = await ok(as('s1', 'idx_chat_send', { chatId: 's2', text: 'Look at these', attachments: ['u1:p0', 'u1:f0'] }));
      expect(d).toMatchObject({ chatId: 's2', attached: ['a.png', 'Spec Doc.pdf'] });
      expect(sent().at(-1)).toMatchObject({ id: 's2', input: { text: "[From Team Lead, on the Owner's request]\nLook at these\n\n@/Users/x/Spec Doc.pdf", images: [`${STORE}/a.png`] } });
    });

    it('IDX-1764 idx_chat_attach puts the caller\'s own attachments in another chat\'s message box and never sends', async () => {
      on(r, 'chats');
      const before = sent().length;
      const d = await ok(as('s1', 'idx_chat_attach', { chatId: 's2', attachments: ['u1:p0', 'u1:f0'] }));
      expect(d).toMatchObject({ chatId: 's2', attached: ['a.png', 'Spec Doc.pdf'], sent: false });
      expect(r.attached).toEqual([{ projectId: P1, sessionId: 's2', paths: [`${STORE}/a.png`, '/Users/x/Spec Doc.pdf'] }]);
      expect(sent().length).toBe(before);
      expect(JSON.stringify(d)).not.toContain('/Users/x');
    });

    it('IDX-1764 idx_chat_attach refuses an id that is not the caller\'s, itself, a path, and a chat in another project the person did not name', async () => {
      on(r, 'chats');
      expect(await err(as('s1', 'idx_chat_attach', { chatId: 's2', attachments: ['u9:p0'] }), 'not_found')).toContain('No attachment u9:p0');
      expect(await err(as('s1', 'idx_chat_attach', { chatId: 's2', attachments: ['/etc/passwd'] }), 'not_found')).toContain('No attachment');
      expect(await err(as('s1', 'idx_chat_attach', { chatId: 's1', attachments: ['u1:p0'] }), 'not_allowed')).toBeTruthy();
      expect(await err(b.call('idx_chat_attach', { chatId: 's2', attachments: ['u1:p0'] }, 's1'), 'not_verified')).toBeTruthy();
      expect(r.attached).toEqual([]);
    });

    it('refuses anything that is not an id of the caller\'s own chat, before anything is sent', async () => {
      on(r, 'chats');
      const before = sent().length;
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's2', text: 'x', attachments: ['u9:p0'] }), 'not_found')).toContain('No attachment u9:p0');
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's2', text: 'x', attachments: ['/etc/passwd'] }), 'not_found')).toContain('No attachment');
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's2', text: 'x', attachments: Array.from({ length: 21 }, (_, i) => `u1:p${i}`) }), 'bad_input')).toBeTruthy();
      files.delete(`${STORE}/a.png`);
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's2', text: 'x', attachments: ['u1:p0'] }), 'not_found')).toContain('not on this Mac');
      files.set('/Users/x/Spec Doc.pdf', 60 * 1024 * 1024);
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's2', text: 'x', attachments: ['u1:f0'] }), 'too_big')).toContain('over');
      expect(sent().length).toBe(before);
    });

    it('idx_worker_start (one and a list) and idx_worker_note carry them to the Worker', async () => {
      await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'Read the spec', accountId: 'personal', attachments: ['u1:p0', 'u1:f0'] }));
      expect(delegated.at(-1)).toMatchObject({ task: 'Read the spec', images: [`${STORE}/a.png`], files: ['/Users/x/Spec Doc.pdf'] });
      await ok(as('s1', 'idx_worker_start', { workers: [{ cli: 'claude', task: 'A', attachments: ['u1:f0'] }, { cli: 'claude', task: 'B' }] }));
      expect(delegated.at(-2)).toMatchObject({ task: 'A', files: ['/Users/x/Spec Doc.pdf'] });
      expect(delegated.at(-1)).not.toHaveProperty('files');
      await ok(as('s1', 'idx_worker_note', { workerId: 'w1', text: 'See the picture', attachments: ['u1:p0'] }));
      expect(notes.at(-1)).toEqual({ id: 'w1', text: 'See the picture', attach: { images: [`${STORE}/a.png`], files: [] } });
      expect(await err(as('s1', 'idx_worker_note', { workerId: 'w1', text: 'x', attachments: ['u9:p0'] }), 'not_found')).toBeTruthy();
    });
  });

  describe('choosing how a Worker runs', () => {
    it('idx_accounts_list names each account\'s agent, the models it can run now (with effort levels) and the plan left', async () => {
      const d = await ok(as('s1', 'idx_accounts_list'));
      expect((d.accounts as Array<Record<string, unknown>>)[0]).toMatchObject({
        id: 'personal', agent: 'Claude', usage: [{ window: 'seven_day', percent: 40, percentLeft: 60 }],
        models: [{ id: 'm-big', effortLevels: ['low', 'high'] }, { id: 'm-small', supportsEffort: false }],
      });
      expect((await ok(as('s1', 'idx_accounts_list', { models: false }))).accounts).toEqual([expect.not.objectContaining({ models: expect.anything() })]);
      expect(JSON.stringify(d)).not.toContain(SECRET);
    });

    it('a model must be one the account offers now; an effort one that model offers; nothing unlisted runs', async () => {
      await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', model: 'm-big', effort: 'high' }));
      expect(delegated.at(-1)).toMatchObject({ model: 'm-big', effort: 'high' });
      const n = delegated.length;
      env.tick(61_000);
      expect(await err(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', model: 'made-up' }), 'bad_input')).toContain('not a model');
      expect(await err(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', model: 'm-big', effort: 'max' }), 'bad_input')).toContain('effort');
      expect(await err(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', model: 'm-small', effort: 'low' }), 'bad_input')).toContain('no effort');
      env.tick(61_000);
      r.app.models.personal = [];
      expect(await err(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', model: 'm-big' }), 'not_allowed')).toContain('no model list');
      expect(delegated.length).toBe(n);
    });

    it('an effort is refused up front for an agent that has none (Gemini, Cursor, Kimi), not silently dropped', async () => {
      r.app.firstProfiles = [{ id: 'gem', label: 'Gemini', provider: 'gemini', env: {}, kind: 'gemini-default', metered: false }];
      expect(await err(as('s1', 'idx_worker_start', { cli: 'gemini', task: 'x', accountId: 'gem', effort: 'low' }), 'bad_input')).toContain('no thinking effort');
      expect(delegated).toEqual([]);
    });

    it('a Cursor model that bills per token is never chosen by a coordinator; an included one is', async () => {
      r.app.firstProfiles = [{ id: 'cur', label: 'Cursor', provider: 'cursor', env: {}, kind: 'cursor-default', metered: false }];
      r.app.models.cur = [model('composer-2'), model('gpt-x')];
      await ok(as('s1', 'idx_worker_start', { cli: 'cursor', task: 'x', accountId: 'cur', model: 'composer-2' }));
      expect(await err(as('s1', 'idx_worker_start', { cli: 'cursor', task: 'x', accountId: 'cur', model: 'gpt-x' }), 'needs_person')).toContain('billed per token');
    });

    it('a named mode is never more permissive than the coordinator\'s own; stricter is kept and a lowered one says so', async () => {
      on(r, 'dangerous');
      env.tick(61_000);
      r.app.sessions.find((x) => x.id === 's1')!.permissionMode = 'bypass';
      r.app.defaultMode = 'accept-edits';
      const low = await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', mode: 'bypass' }));
      expect(delegated.at(-1)).toMatchObject({ mode: 'bypass' });
      expect(low).not.toHaveProperty('modeLowered');
      await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', mode: 'plan' }));
      expect(delegated.at(-1)).toMatchObject({ mode: 'plan' });
      env.tick(61_000);
      r.app.defaultMode = null; // never chosen: the app default (Ask first) applies
      await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', mode: 'accept-edits' }));
      expect(delegated.at(-1)).toMatchObject({ mode: 'accept-edits' });
      // ticket 1739: no mode named = the lead's own mode (here Run without asking), said in the answer.
      const inh = await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'no mode asked', accountId: 'personal' }));
      expect(delegated.at(-1)).toMatchObject({ mode: 'bypass' });
      expect(inh).toMatchObject({ inherited: { from: 's1', mode: true } });
    });

    it('the result says which agent and model the coordinator chose', async () => {
      const d = await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', model: 'm-big' }));
      expect(d).toMatchObject({ cli: 'claude', model: 'm-big', chosen: 'Claude · m-big' });
    });

    it('idx_chat_create by a coordinator takes an effort and the same model check', async () => {
      on(r, 'chats');
      await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', model: 'm-big', effort: 'low' }));
      expect(r.app.calls.filter((c) => c.method === 'session.create').at(-1)?.params).toMatchObject({ model: 'm-big', chatOptions: { effort: 'low' } });
      expect(await err(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', model: 'made-up' }), 'bad_input')).toContain('not a model');
      // an ordinary chat keeps what it had (no check on a model it names)
      expect(await ok(as('s3', 'idx_chat_create', { projectId: P1, cli: 'claude', model: 'm-large' }))).toMatchObject({ model: 'm-large' });
    });
  });

  describe('changing a running Worker', () => {
    beforeEach(() => { workers.push(row({ childId: 'w1', sessionId: 's2' })); });

    it('changes the model and effort of a Worker this chat started, logs it with Undo, and Undo puts both back', async () => {
      r.app.sessions.find((x) => x.id === 's2')!.model = 'm-small';
      const d = await ok(as('s1', 'idx_worker_set', { workerId: 'w1', model: 'm-big', effort: 'high' }));
      expect(d).toMatchObject({ workerId: 'w1', chatId: 's2', changed: true, model: 'm-big', effort: 'high', changeId: expect.any(String) });
      expect(r.app.sessions.find((x) => x.id === 's2')).toMatchObject({ model: 'm-big', chatOptions: { effort: 'high' } });
      expect(r.bridge.state().changes[0]).toMatchObject({ tool: 'idx_worker_set', caller: 's1', undo: { kind: 'chatSettings', target: 's2' } });
      expect(await ok(as('s1', 'idx_worker_set', { workerId: 'w1', model: 'm-big', effort: 'high' }))).toMatchObject({ changed: false });
      on(r, 'orchestrate');
      await ok(r.bridge.call('idx_undo', { changeId: d.changeId }));
      expect(r.app.sessions.find((x) => x.id === 's2')).toMatchObject({ model: 'm-small' });
      expect(r.app.sessions.find((x) => x.id === 's2')?.chatOptions?.effort).toBeUndefined();
    });

    it('only the Workers it started; the same validation; the account and the mode are not offered', async () => {
      r.settings.set({ mcpControlChats: false });
      workers.push(row({ childId: 'w2', sessionId: 's2', mainId: 's3' }));
      expect(await err(as('s1', 'idx_worker_set', { workerId: 'w2', model: 'm-big' }), 'not_allowed')).toBe(ORCH_MCP.notYourWorker);
      expect(await err(as('s1', 'idx_worker_set', { workerId: 'w1', model: 'made-up' }), 'bad_input')).toContain('not a model');
      expect(await err(as('s1', 'idx_worker_set', { workerId: 'w1' }), 'bad_input')).toBeTruthy();
      expect(await err(as('s1', 'idx_worker_set', { workerId: 'w1', model: 'm-big', mode: 'bypass' }), 'bad_input')).toBeTruthy();
      expect(await err(as('s1', 'idx_worker_set', { workerId: 'w1', accountId: 'other' }), 'bad_input')).toBeTruthy();
      workers.push(row({ childId: 'w3', sessionId: undefined } as Partial<OrchRow>));
      delete (workers.at(-1) as { sessionId?: string }).sessionId;
      expect(await err(as('s1', 'idx_worker_set', { workerId: 'w3', model: 'm-big' }), 'conflict')).toContain('not started');
      // idx_chat_set on someone else's chat stays behind the person's switch for a coordinator
      expect(await err(as('s1', 'idx_chat_set', { chatId: 's3', model: 'm-big' }), 'switch_off')).toContain('Run chats');
    });

    it('stops it (existing tool), and a coordinator never answers an approval, even with every switch on', async () => {
      expect(await ok(as('s1', 'idx_worker_stop', { workerId: 'w1' }))).toMatchObject({ stopped: true });
      on(r, 'dangerous', 'chats');
      const before = r.app.calls.length;
      expect(await err(as('s1', 'idx_approval_answer', { chatId: 's1', approvalId: 'perm1', decision: 'allow' }), 'not_allowed')).toContain('never answers an approval');
      expect(r.app.calls.slice(before).filter((c) => c.method === 'session.answerPermission')).toEqual([]);
      expect(r.app.pending.find((x) => x.id === 'perm1')?.resolvedAs).toBeUndefined();
    });
  });

  describe('a note to a chat that runs without asking (the ceiling is for starting chats, not for notes)', () => {
    const runsFree = (): void => { r.app.sessions.find((x) => x.id === 's2')!.permissionMode = 'bypass'; };

    it('in a turn the person started: delivered, marked as from the coordinator on the person\'s behalf, and the target\'s mode is untouched', async () => {
      on(r, 'chats'); runsFree();
      const d = await ok(as('s1', 'idx_chat_send', { chatId: 's2', text: 'Are the reachouts running?' }));
      expect(d).toMatchObject({ chatId: 's2' });
      expect(sent().at(-1)?.input.text).toBe("[From Team Lead, on the Owner's request]\nAre the reachouts running?");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ chatId: 's2', message: { role: 'system', parts: [{ type: 'notice', title: "From Team Lead, on the Owner's request" }] } });
      expect(r.app.sessions.find((x) => x.id === 's2')?.permissionMode).toBe('bypass');
      expect(r.app.calls.some((c) => c.method === 'session.setMode')).toBe(false);
    });

    it('in a turn the person did not start (a notice, a worker report, a wake): refused, with the clearer message; nothing sent', async () => {
      on(r, 'chats'); runsFree(); person = false;
      const before = sent().length;
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's2', text: 'x' }), 'not_allowed')).toContain('answers a message the person wrote');
      expect(sent().length).toBe(before);
      expect(rows).toEqual([]);
    });

    describe('IDX-1587: a note above the ceiling in a turn the person did not start is held as a question for the person', () => {
      type Spec = { question: string; header: string; options: Array<{ label: string; description: string }>; onAnswer: (p: string | null) => void | Promise<void> };
      let cards: Array<{ chatId: string; spec: Spec }>;
      let hb: CliBridge;
      const hold = (chat: string, tool: string, a: Record<string, unknown>) => hb.call(tool, a, chat, id.token(chat));
      beforeEach(() => {
        cards = [];
        const d = (b as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d;
        hb = new CliBridge({ ...d, askPerson: (chatId, spec) => { cards.push({ chatId, spec }); return `q${cards.length}`; } });
      });

      it('nothing is sent; the coordinator\'s chat gets "Send this note to <chat>? It runs without asking." with Send and Don\'t send', async () => {
        on(r, 'chats'); runsFree(); person = false;
        const before = sent().length;
        expect(await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'ship it' }), 'needs_person')).toContain('Not sent yet');
        expect(sent().length).toBe(before);
        expect(cards).toHaveLength(1);
        expect(cards[0]!.chatId).toBe('s1');
        expect(cards[0]!.spec.question).toMatch(/^Send this note to .+\? It runs without asking\.$/);
        expect(cards[0]!.spec.options.map((o) => o.label)).toEqual(['Send', "Don't send"]);
        expect(rows).toEqual([]);
      });

      it('the person pressing Send delivers it once, marked as on the Owner\'s request; Don\'t send and a closed card send nothing; the same note is not asked twice', async () => {
        on(r, 'chats'); runsFree(); person = false;
        await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'ship it' }), 'needs_person');
        await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'ship it' }), 'needs_person');
        expect(cards).toHaveLength(1);
        await cards[0]!.spec.onAnswer("Don't send");
        expect(sent().filter((x) => x.input.text.includes('ship it'))).toHaveLength(0);
        await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'ship it' }), 'needs_person');
        expect(cards).toHaveLength(2);
        await cards[1]!.spec.onAnswer(null);
        await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'ship it' }), 'needs_person');
        await cards[2]!.spec.onAnswer('Send');
        const got = sent().filter((x) => x.input.text.includes('ship it'));
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ id: 's2', input: { text: "[From Team Lead, on the Owner's request]\nship it" } });
      });

      it('a note at or below the ceiling needs no card, and a person turn needs none either', async () => {
        on(r, 'chats'); person = false;
        await ok(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'plain' }));
        expect(cards).toEqual([]);
        runsFree(); person = true;
        await ok(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'again' }));
        expect(cards).toEqual([]);
      });

      it('at most a few notes wait at once', async () => {
        on(r, 'chats'); runsFree(); person = false;
        for (let i = 0; i < 5; i++) await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: `n${i}` }), 'needs_person');
        await err(hold('s1', 'idx_chat_send', { chatId: 's2', text: 'n5' }), 'rate_limited');
        expect(cards).toHaveLength(5);
      });
    });

    it('the project scope still holds: a Team Lead cannot send to a chat of another project, even in a person turn', async () => {
      on(r, 'chats'); r.app.sessions.find((x) => x.id === 's3')!.permissionMode = 'bypass';
      expect(await err(as('s1', 'idx_chat_send', { chatId: 's3', text: 'x' }), 'not_allowed')).toBe(MASTER_CHAT.copy.otherProject);
    });

    it('starting a chat keeps the ceiling in a person turn: a new chat is never freer than the chat that starts it', async () => {
      on(r, 'chats');
      r.app.sessions.find((x) => x.id === 's1')!.permissionMode = 'ask';
      expect(await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'bypass' }))).toMatchObject({ modeLowered: { asked: 'bypass', used: 'ask' } });
      expect(await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', mode: 'accept-edits' }))).toMatchObject({ modeLowered: { asked: 'accept-edits', used: 'ask' } });
      expect(await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'x', accountId: 'personal', mode: 'bypass' }))).toMatchObject({ modeLowered: { asked: 'bypass', used: 'ask' } });
    });
  });

  describe('find answers a few rows, the ones that matter first', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const w = (id: string, state: WorkRow['state'], ageDays: number, owner = 's2'): WorkRow => ({
      id, title: `Ship ${id}`, projectId: P1, state, closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null, onList: true, running: { helpers: 0, jobs: 0 }, newReply: false,
      createdAt: 1, updatedAt: 1, closedAt: null, createdBy: 'person', owner: { sessionId: owner, missing: false, title: id, kind: 'claude', model: null },
      chats: [{ sessionId: owner, role: 'owner', addedAt: 1, missing: false, title: id, state: 'idle' }], lastActivityAt: env.deps.now() - ageDays * DAY, did: null, needs: null,
    });
    beforeEach(() => { on(r, 'chatText'); });

    it('at most 5 by default: working and waiting first, then newest; older than 30 days hidden while newer ones match; the answer counts the rest', async () => {
      r.app.works.push(w('a', 'open', 40), w('b', 'working', 20), w('c', 'open', 1), w('d', 'needs_you', 25), w('e', 'open', 3), w('f', 'open', 2), w('g', 'open', 5), w('h', 'open', 90));
      const d = await ok(as('s1', 'idx_work_find', { query: 'Ship' }));
      expect((d.rows as Array<{ title: string }>).map((x) => x.title)).toEqual(['Ship d', 'Ship b', 'Ship c', 'Ship f', 'Ship e']);
      expect(d).toMatchObject({ matched: 8, shown: 5, moreCount: 1, olderHidden: 2 });
      const more = await ok(as('s1', 'idx_work_find', { query: 'Ship', includeOlder: true, limit: 8 }));
      expect(more).toMatchObject({ shown: 8, moreCount: 0, olderHidden: 0 });
    });

    it('rows older than a month show when nothing newer matches; the coordinator\'s own chat is never a result', async () => {
      r.app.works.push(w('old', 'open', 60), w('self', 'working', 0, 's1'));
      const d = await ok(as('s1', 'idx_work_find', { query: 'Ship' }));
      expect((d.rows as Array<{ title: string }>).map((x) => x.title)).toEqual(['Ship old']);
    });
  });

  describe('names and paging (a first overview never cuts a list silently)', () => {
    beforeEach(() => { on(r, 'chatText'); });

    it('every coordinator chat carries its role and role name, never its first prompt; the person\'s own name wins', async () => {
      const a = r.app;
      a.sessions.push(a.chat({ id: 'ceo', projectId: P2, title: 'Casual catch-up about recent work', status: 'idle', role: 'master', masterScope: 'all' }), a.chat({ id: 'tl', projectId: P1, title: 'Session status check', status: 'idle', role: 'master' }), a.chat({ id: 'boss', projectId: P1, title: 'x', status: 'idle', role: 'master', masterName: 'Site boss' }));
      const rows = (await ok(r.bridge.call('idx_chats_list', {}))).chats as Array<{ id: string; role?: string; roleName?: string; title?: string }>;
      const by = (id: string) => rows.find((x) => x.id === id)!;
      expect(by('ceo')).toMatchObject({ role: 'ceo', roleName: 'CEO', title: 'CEO' });
      expect(by('tl')).toMatchObject({ role: 'team_lead', roleName: 'Team Lead \u00b7 Alpha project', title: 'Team Lead \u00b7 Alpha project' });
      expect(by('boss')).toMatchObject({ roleName: 'Site boss', title: 'Site boss' });
      expect(by('s1')).not.toHaveProperty('role');
    });

    it('idx_team_lead gives the Team Lead chat id of a project and makes one when there is none (create false only looks); a Team Lead cannot ask for another project', async () => {
      expect(await ok(as('s1', 'idx_team_lead', { projectId: P1, create: false }))).toMatchObject({ exists: false, chatId: null });
      expect(r.app.sessions.some((x) => x.role === 'master')).toBe(false);
      on(r, 'chats');
      // A chat that is not a coordinator only looks, whatever it passes.
      expect(await ok(r.bridge.call('idx_team_lead', { projectId: P1 }))).toMatchObject({ exists: false, chatId: null });
      expect(r.app.sessions.some((x) => x.role === 'master')).toBe(false);
      const made = await ok(as('s1', 'idx_team_lead', { projectId: P1 }));
      expect(made).toMatchObject({ exists: true, created: true, chatId: expect.any(String), link: expect.any(String) });
      expect(await ok(as('s1', 'idx_team_lead', { projectId: P1 }))).toMatchObject({ exists: true, created: false, chatId: made.chatId });
      expect(await err(as('s1', 'idx_team_lead', { projectId: P2, create: true }), 'not_allowed')).toBe(MASTER_CHAT.copy.otherProject);
    });

    it('lists page with a cursor and say plainly what is left; nothing is cut without a word', async () => {
      for (let i = 0; i < 7; i++) r.app.sessions.push(r.app.chat({ id: `x${i}`, projectId: P1, title: `T${i}`, status: 'idle', lastEventAt: 100 + i }));
      const one = await ok(as('s1', 'idx_chats_list', { limit: 4, projectId: P1 }));
      expect(one).toMatchObject({ truncated: true, nextCursor: '4', total: 9 });
      expect(String(one.page)).toContain('Showing 1 to 4 of 9');
      const two = await ok(as('s1', 'idx_chats_list', { limit: 4, projectId: P1, cursor: '4' }));
      expect((two.chats as unknown[]).length).toBe(4);
      const three = await ok(as('s1', 'idx_chats_list', { limit: 4, projectId: P1, cursor: '8' }));
      expect(three).toMatchObject({ truncated: false, nextCursor: null });
      expect(String(three.page)).toContain('Nothing is cut');
      const p = await ok(r.bridge.call('idx_projects_list', { limit: 1 }));
      expect(p).toMatchObject({ truncated: true, nextCursor: '1' });
    });

    it('idx_running_list: everything running with its flags; names only with "Chat titles and text"; a Team Lead sees its own project, the CEO and others see all; flaggedOnly narrows', async () => {
      r.settings.set({ mcpReadChats: false });
      const bare = await ok(r.bridge.call('idx_running_list', {}));
      expect(bare.items).toHaveLength(2);
      expect(JSON.stringify(bare)).not.toContain('SECRET-NAME');
      expect(bare.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'task:a', kind: 'helper', flags: [{ rule: 'long', since: 3 }] })]));
      r.settings.set({ mcpReadChats: true });
      const named = await ok(r.bridge.call('idx_running_list', { flaggedOnly: true }));
      expect(named.items).toEqual([expect.objectContaining({ id: 'task:a', name: 'Explore SECRET-NAME', flagText: ['Running for 7 h'] })]);
      const lead = await ok(as('s1', 'idx_running_list', {})); // s1 is a Team Lead here
      expect(lead).toMatchObject({ projectId: P1 });
      expect((lead.items as Array<{ id: string }>).map((i) => i.id)).toEqual(['task:a']);
      expect(((await ok(as('s3', 'idx_running_list', {}))).items as unknown[]).length).toBe(2); // not a Team Lead: everything
      r.app.running = false;
      expect(await ok(r.bridge.call('idx_running_list', {}))).toMatchObject({ enabled: false, items: [] });
    });

    it('idx_running_list adds the port, processor and memory of a program; idx_running_stop (ticket 1792) stops one background program, is logged, never stops a chat or Worker, and a Team Lead reaches only its own project', async () => {
      r.app.stops.length = 0;
      const list = await ok(r.bridge.call('idx_running_list', {}));
      expect((list.items as Array<Record<string, unknown>>).find((i) => i.id === 'task:b')).toMatchObject({ ports: [8000], cpuPercent: 0.5, memoryMb: 20 });
      expect((list.items as Array<Record<string, unknown>>).find((i) => i.id === 'task:a')).not.toHaveProperty('ports');
      expect(await ok(r.bridge.call('idx_running_stop', { jobId: 'task:b' }))).toEqual({ jobId: 'task:b', stopped: true });
      expect(r.app.stops).toEqual(['task:b']);
      expect(await err(r.bridge.call('idx_running_stop', { jobId: 'chat:s2' }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_running_stop', { jobId: 'worker:c1' }), 'bad_input')).toBeTruthy();
      expect(await err(r.bridge.call('idx_running_stop', { jobId: 'task:nope' }), 'not_found')).toBeTruthy();
      expect(r.app.stops).toEqual(['task:b']); // nothing was signalled for the refused ones
      expect(await err(as('s1', 'idx_running_stop', { jobId: 'task:b' }), 'not_allowed')).toBeTruthy(); // s1 is a Team Lead of another project than task:b's
      expect(await ok(as('s1', 'idx_running_stop', { jobId: 'task:a' }))).toMatchObject({ stopped: true }); // its own project
    });

    it('idx_restart_cutoff (IDX-1765): the chats the restart cut off and what happened to each; titles only with "Chat titles and text"', async () => {
      r.settings.set({ mcpReadChats: false });
      const bare = await ok(r.bridge.call('idx_restart_cutoff', {}));
      expect(bare).toMatchObject({ at: 1000, count: 2 });
      expect(bare.items).toEqual([
        expect.objectContaining({ chatId: 's2', was: 'working', outcome: 'held', held: 'off' }),
        expect.objectContaining({ chatId: 's3', was: 'waiting', outcome: 'asking' }),
      ]);
      expect(JSON.stringify(bare.items)).not.toContain('title');
      expect(JSON.stringify(bare.items)).not.toContain('cutOffTasks'); // helper and job names come from chat text: same gate as titles
      expect(JSON.stringify(bare.items)).not.toContain('Explore tests');
      r.settings.set({ mcpReadChats: true });
      const named = await ok(r.bridge.call('idx_restart_cutoff', {}));
      expect((named.items as Array<{ chatId: string; cutOffTasks?: unknown }>).find((i) => i.chatId === 's2')?.cutOffTasks).toEqual([{ kind: 'helper', name: 'Explore tests' }]);
      expect((named.items as Array<{ title?: string }>).every((i) => typeof i.title === 'string')).toBe(true);
    });

    it('idx_overview: one row per project with counts and the top chats, busiest first; pages; leaves out its own chat', async () => {
      r.app.sessions.push(r.app.chat({ id: 'tl', projectId: P1, title: 'x', status: 'idle', role: 'master' }));
      const d = await ok(r.bridge.call('idx_overview', { top: 2 }));
      const rows = d.projects as Array<{ projectId: string; chats: number; needsYou: number; working: number; top: Array<{ id: string }>; teamLeadChatId?: string }>;
      expect(rows.map((x) => x.projectId)).toEqual([P1, P2]);
      expect(rows[0]).toMatchObject({ needsYou: 1, working: 1, teamLeadChatId: 'tl' });
      expect(rows[0]!.top.map((x) => x.id)).toEqual(['s1', 's2']);
      expect(d).toMatchObject({ total: 2, truncated: false });
      expect(await ok(r.bridge.call('idx_overview', { limit: 1 }))).toMatchObject({ truncated: true, nextCursor: '1' });
      const own = (await ok(as('s3', 'idx_overview', { allProjects: true }))).projects as Array<{ projectId: string; chats: number }>;
      expect(own.find((x) => x.projectId === P2)).toMatchObject({ chats: 0 }); // a caller's own chat is not counted; its project is still a row
      expect(own.find((x) => x.projectId === P1)!.chats).toBeGreaterThan(0);
    });

    it('idx_overview covers every project and every chat in its counts; only the top chats are cut, and it says by how many', async () => {
      for (let i = 0; i < 9; i++) r.app.sessions.push(r.app.chat({ id: `more${i}`, projectId: P1, title: `More ${i}`, status: 'idle', lastEventAt: 200 + i }));
      const d = await ok(r.bridge.call('idx_overview', { top: 2 }));
      const rows = d.projects as Array<{ projectId: string; chats: number; top: unknown[]; moreChats: number }>;
      const p1 = rows.find((x) => x.projectId === P1)!;
      expect(p1.top).toHaveLength(2);
      expect(p1.moreChats).toBe(p1.chats - 2);
      expect(d.totals).toMatchObject({ chats: rows.reduce((n, x) => n + x.chats, 0) });
      expect(String(d.note)).toContain('moreChats');
      expect(String(d.note)).not.toMatch(/every chat is listed/i);
      expect(d).toMatchObject({ truncated: false, nextCursor: null });
    });
  });

  describe('IDX-1587: chain fixes', () => {
    it('idx_worker_start (one, and a list) answers with the new Worker\'s chat id and link, the shape the list tools use', async () => {
      on(r, 'orchestrate', 'chatText');
      const one = await ok(as('s1', 'idx_worker_start', { cli: 'claude', task: 'Write it', accountId: 'personal' }));
      expect(one).toMatchObject({ chatId: 's2', link: expect.stringContaining('s2') });
      const listed = (await ok(as('s1', 'idx_chats_list', {}))).chats as Array<{ id: string; link?: string }>;
      expect(one.link).toBe(listed.find((x) => x.id === 's2')!.link);
      const many = await ok(as('s1', 'idx_worker_start', { workers: [{ cli: 'claude', task: 'A', accountId: 'personal' }, { cli: 'claude', task: 'B', accountId: 'personal' }] }));
      for (const w of many.workers as Array<{ chatId: string; link: string }>) expect(w).toMatchObject({ chatId: 's2', link: expect.any(String) });
    });

    it('idx_chat_create never makes a coordinator', async () => {
      on(r, 'chats');
      const made = await ok(as('s1', 'idx_chat_create', { projectId: P1, cli: 'claude', title: 'Team Lead' }));
      expect(made).not.toHaveProperty('role');
      expect(r.app.sessions.some((x) => x.role === 'master')).toBe(false);
    });

    it('idx_approvals_list and idx_changes_list page with a cursor and a total', async () => {
      on(r, 'chats');
      for (let i = 0; i < 3; i++) await ok(as('s1', 'idx_chat_send', { chatId: 's2', text: `m${i}` }));
      const page = await ok(as('s1', 'idx_changes_list', { limit: 2 }));
      expect(page).toMatchObject({ total: expect.any(Number) });
      if ((page.total as number) > 2) expect(page).toMatchObject({ truncated: true, nextCursor: '2' });
      const approvals = await ok(as('s1', 'idx_approvals_list', {}));
      expect(approvals).toMatchObject({ total: expect.any(Number), truncated: false, nextCursor: null });
    });
  });

  describe('IDX-1587: the CEO reads a chat in any project; a Team Lead and an ordinary chat stay in their own', () => {
    it('idx_read_chat and idx_worker_review agree: CEO yes, Team Lead refused with what to do, ordinary refused as before', async () => {
      const memDb = openDatabase(':memory:');
      for (const p of [P1, P2]) memDb.prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, ?, 1, 1)').run(p, p, `/tmp/nope-${p}`, 'repo');
      for (const [sid, pid] of [['s1', P1], ['s2', P1], ['s3', P2]] as const) memDb.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, 50, 0)").run(sid, pid, sid);
      memDb.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m1', 's3', 'assistant', JSON.stringify([{ type: 'text', text: 'Elsewhere answer' }]), 11);
      r.app.msgs.s3 = [{ id: 'm1', sessionId: 's3', role: 'assistant', ts: 11, parts: [{ type: 'text', text: 'Elsewhere answer' }] }];
      let role: Record<string, 'project' | 'all'> = { s1: 'all' };
      const d = (b as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d;
      const bm = new CliBridge({ ...d, memory: new ProjectMemory({ db: memDb, search: new ChatSearchIndex(memDb), embeddingsOn: () => false }), masterOf: (c) => role[c] ?? null });
      const asM = (chat: string, tool: string, a: Record<string, unknown>) => bm.call(tool, a, chat, id.token(chat));
      const reads: Array<[string, Record<string, unknown>]> = [['idx_read_chat', { chatId: 's3', count: 2, maxChars: 8000 }], ['idx_worker_review', { chatId: 's3', count: 5 }]];
      for (const [tool, args] of reads) {
        expect((await asM('s1', tool, args)).ok, `CEO ${tool}`).toBe(true);
        expect(await err(asM('s2', tool, args), 'not_allowed'), `ordinary ${tool}`).toBe(tool === 'idx_read_chat' ? PROJECT_MEMORY.copy.otherProject : ORCH_MCP.otherProject);
        role = { s1: 'project' };
        expect(await err(asM('s1', tool, args), 'not_allowed'), `Team Lead ${tool}`).toBe(MASTER_CHAT.copy.otherProject);
        expect(MASTER_CHAT.copy.otherProject).toContain('ask the CEO');
        role = { s1: 'all' };
      }
      expect((await ok(asM('s1', 'idx_read_chat', { chatId: 's3' }))).turns).toEqual([expect.objectContaining({ text: 'Elsewhere answer' })]);
      // A chat does not exist: still not found for the CEO.
      expect(await err(asM('s1', 'idx_read_chat', { chatId: 'nope' }), 'not_found')).toContain('No chat');
      memDb.close();
    });
  });

  describe('talking back and forth', () => {
    beforeEach(() => { workers.push(row({ childId: 'w1', sessionId: 's2' })); });

    it('send a note, wait for the Worker to finish, read its reply, send the next note', async () => {
      const memDb = openDatabase(':memory:');
      memDb.prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, ?, 1, 1)').run(P1, 'alpha', '/tmp/nope', 'repo');
      for (const sid of ['s1', 's2']) memDb.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, 50, 0)").run(sid, P1, sid);
      const parts = (t: string): string => JSON.stringify([{ type: 'text', text: t }]);
      memDb.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m1', 's2', 'user', parts('Fix the parser'), 10);
      memDb.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m2', 's2', 'assistant', parts('Which style do you want: tabs or spaces?'), 11);
      const d = (b as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d;
      const loop = new CliBridge({
        ...d, memory: new ProjectMemory({ db: memDb, search: new ChatSearchIndex(memDb), embeddingsOn: () => false }),
        sleep: async (ms) => { env.tick(ms); r.app.sessions.find((x) => x.id === 's2')!.status = 'idle'; },
      });
      const asL = (tool: string, a: Record<string, unknown> = {}) => loop.call(tool, a, 's1', id.token('s1'));
      r.app.sessions.find((x) => x.id === 's2')!.status = 'working';
      expect(await ok(asL('idx_worker_note', { workerId: 'w1', text: 'Start with the lexer' }))).toMatchObject({ sent: true });
      expect(notes.at(-1)).toMatchObject({ id: 'w1', text: 'Start with the lexer' });
      expect(await ok(asL('idx_chat_wait', { chatId: 's2', timeoutSec: 5 }))).toMatchObject({ state: 'idle', timedOut: false });
      const read = await ok(asL('idx_read_chat', { chatId: 's2' }));
      expect((read.turns as Array<{ text: string }>).map((t) => t.text)).toContain('Which style do you want: tabs or spaces?');
      expect(await ok(asL('idx_worker_note', { workerId: 'w1', text: 'The person said: tabs' }))).toMatchObject({ sent: true });
      expect(notes.map((n) => n.text)).toEqual(['Start with the lexer', 'The person said: tabs']);
      memDb.close();
    });

    it('a Worker waiting on a question or approval: the coordinator may pass on what the person said, and that answers nothing', async () => {
      on(r, 'chats');
      r.app.pending.push({ id: 'perm-w', sessionId: 's2', tool: 'Bash', input: { command: 'rm -rf build' }, ts: 4, title: 'Run a command', risk: { level: 'serious', reason: 'delete' } });
      await ok(as('s1', 'idx_chat_send', { chatId: 's2', text: 'The person said: yes, go ahead' }));
      expect(r.app.calls.filter((c) => c.method === 'session.answerPermission')).toEqual([]);
      expect(r.app.pending.find((x) => x.id === 'perm-w')?.resolvedAs).toBeUndefined();
    });
  });
});

describe('IDX-1747 (phase 1b) a chat organises the sidebar: pin, put away, move, project pin / order / name / colour, folds', () => {
  let env: TestEnv; let r: Rig; let b: CliBridge; let id: CallerIdentity;
  const told: Array<{ keys: string[]; by: { chatId: string; changeId: string } }> = [];
  const chat = (who: string, tool: string, a: Record<string, unknown> = {}) => b.call(tool, a, who, id.token(who), { scoped: true });
  beforeEach(() => {
    env = makeTestEnv(); r = rig(env); told.length = 0;
    id = new CallerIdentity(env.deps.db);
    b = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, identity: id, settingChangedBy: (p) => { told.push(p); } });
  });
  afterEach(() => env.cleanup());
  const sess = (sid: string) => r.app.sessions.find((x) => x.id === sid)!;

  it('pin and unpin a chat; the same value changes nothing; Undo puts it back (the person undoes it, a chat undoes only settings)', async () => {
    const d = await ok(chat('s1', 'idx_chat_pin', { chatId: 's2', pinned: true }));
    expect(d).toMatchObject({ pinned: true, changed: true });
    expect(sess('s2').pinned).toBe(true);
    expect(await ok(chat('s1', 'idx_chat_pin', { chatId: 's2', pinned: true }))).toMatchObject({ changed: false });
    expect(b.state().changes[0]).toMatchObject({ tool: 'idx_chat_pin', caller: 's1', group: 'chats' });
    await ok(b.call('idx_undo', { changeId: String(d.changeId) }));
    expect(sess('s2').pinned).toBe(false);
  });

  it('a chat never does it to itself: pin, put away, bring back and move are refused with the one self-target line', async () => {
    for (const [tool, a] of [['idx_chat_pin', { chatId: 's1', pinned: true }], ['idx_chat_put_away', { chatId: 's1' }], ['idx_chat_bring_back', { chatId: 's1' }], ['idx_chat_move', { chatId: 's1', sectionId: null }]] as Array<[string, Record<string, unknown>]>) {
      expect(await err(chat('s1', tool, a), 'not_allowed'), tool).toBe(CONTROL_COPY.selfTarget);
    }
    expect(sess('s1').pinned).toBe(false);
    expect(r.app.snoozes).toEqual([]);
  });

  it('put away until it replies or until a time, bring back, and Undo each; a time in the past is refused', async () => {
    const away = await ok(chat('s1', 'idx_chat_put_away', { chatId: 's2' }));
    expect(away).toMatchObject({ away: true, wakeAt: null, changed: true });
    expect(r.app.snoozes).toMatchObject([{ sessionId: 's2', wakeAt: null }]);
    const later = env.deps.now() + 3_600_000;
    const moved = await ok(chat('s1', 'idx_chat_put_away', { chatId: 's2', wakeAt: later }));
    expect(r.app.snoozes).toMatchObject([{ sessionId: 's2', wakeAt: later }]);
    await ok(b.call('idx_undo', { changeId: String(moved.changeId) }));
    expect(r.app.snoozes).toMatchObject([{ sessionId: 's2', wakeAt: null }]);
    expect(await err(chat('s1', 'idx_chat_put_away', { chatId: 's2', wakeAt: 5 }), 'bad_input')).toContain('future');
    const back = await ok(chat('s1', 'idx_chat_bring_back', { chatId: 's2' }));
    expect(back).toMatchObject({ away: false, changed: true });
    expect(r.app.snoozes).toEqual([]);
    expect(await ok(chat('s1', 'idx_chat_bring_back', { chatId: 's2' }))).toMatchObject({ changed: false });
    await ok(b.call('idx_undo', { changeId: String(back.changeId) }));
    expect(r.app.snoozes).toMatchObject([{ sessionId: 's2', wakeAt: null }]);
    expect(await err(chat('s1', 'idx_chat_put_away', { chatId: 'nope' }), 'not_found')).toBeTruthy();
  });

  it('project pin, order, rename: each logged with Undo; ordering names only pinned projects; a rename to the same name changes nothing', async () => {
    const pin = await ok(chat('s1', 'idx_project_pin', { projectId: P2, pinned: true }));
    expect(r.app.projects.find((p) => p.id === P2)).toMatchObject({ pinned: true, pinRank: 2 });
    const order = await ok(chat('s1', 'idx_project_order', { projectIds: [P2, P1] }));
    expect(order).toMatchObject({ projectIds: [P2, P1], changed: true });
    expect(await ok(chat('s1', 'idx_project_order', { projectIds: [P2, P1] }))).toMatchObject({ changed: false });
    await ok(b.call('idx_undo', { changeId: String(order.changeId) }));
    expect(r.app.projects.map((p) => [p.id, p.pinRank])).toEqual([[P1, 1], [P2, 2]]);
    await ok(b.call('idx_undo', { changeId: String(pin.changeId) }));
    expect(r.app.projects.find((p) => p.id === P2)?.pinned).toBe(false);
    expect(await err(chat('s1', 'idx_project_order', { projectIds: [P2] }), 'bad_input')).toContain('not pinned');
    const ren = await ok(chat('s1', 'idx_project_rename', { projectId: P2, name: '  Beta two ' }));
    expect(r.app.projects.find((p) => p.id === P2)?.name).toBe('Beta two');
    expect(await ok(chat('s1', 'idx_project_rename', { projectId: P2, name: 'Beta two' }))).toMatchObject({ changed: false });
    await ok(b.call('idx_undo', { changeId: String(ren.changeId) }));
    expect(r.app.projects.find((p) => p.id === P2)?.name).toBe('Beta project');
    expect(await err(chat('s1', 'idx_project_pin', { projectId: '33333333-3333-4333-8333-333333333333', pinned: true }), 'not_found')).toBeTruthy();
  });

  it('project colour and folds are host settings: every window is told who changed them; the chat can Undo its own change', async () => {
    const c = await ok(chat('s1', 'idx_project_colour', { projectId: P2, colour: 3 }));
    expect(r.settings.get().uiAccentByProject).toEqual({ [P2]: 3 });
    expect(told).toEqual([{ keys: ['uiAccentByProject'], by: { chatId: 's1', changeId: c.changeId } }]);
    expect(await ok(chat('s1', 'idx_undo', { changeId: String(c.changeId) }))).toMatchObject({ undone: true });
    expect(r.settings.get().uiAccentByProject).toBeUndefined();
    await ok(chat('s1', 'idx_project_colour', { projectId: P2, colour: 3 }));
    await ok(chat('s1', 'idx_project_colour', { projectId: P2, colour: null }));
    expect(r.settings.get().uiAccentByProject).toEqual({});
    expect(await err(chat('s1', 'idx_project_colour', { projectId: P2, colour: 9 }), 'bad_input')).toBeTruthy();

    const f = await ok(chat('s1', 'idx_sidebar_fold', { id: 'chats', open: false }));
    expect(r.settings.get().uiSidebarFolds).toEqual({ chats: false });
    expect(await ok(chat('s1', 'idx_sidebar_fold', { id: 'nextUp', open: true }))).toMatchObject({ changed: true });
    expect(r.settings.get().uiSidebarFolds).toEqual({ chats: false, nextUp: true });
    await ok(chat('s1', 'idx_sidebar_fold', { id: 'chats', open: true })); // back to the default: no entry kept
    expect(r.settings.get().uiSidebarFolds).toEqual({ nextUp: true });
    expect(await err(chat('s1', 'idx_undo', { changeId: String(f.changeId) }), 'conflict')).toBe(CONTROL_COPY.undoStale); // it changed since: not put back over the newer state
    expect(await err(chat('s1', 'idx_sidebar_fold', { id: 'nope', open: true }), 'not_found')).toBeTruthy();
  });

  it('ticket 1791: fold or unfold project rows, all or named; an unknown project is not found; logged; nothing stored', async () => {
    const all = await ok(chat('s1', 'idx_sidebar_projects_fold', { open: false }));
    expect(all).toMatchObject({ open: false, projectIds: null, shown: true });
    expect(r.folded).toEqual([{ open: false }]);
    await ok(chat('s1', 'idx_sidebar_projects_fold', { open: true, projectIds: [P2, P2] }));
    expect(r.folded[1]).toEqual({ open: true, projectIds: [P2] });
    expect(await err(chat('s1', 'idx_sidebar_projects_fold', { open: true, projectIds: ['99999999-9999-4999-8999-999999999999'] }), 'not_found')).toBeTruthy();
    expect(r.folded).toHaveLength(2);
    const log = await ok(chat('s1', 'idx_changes_list', {}));
    expect(JSON.stringify(log)).toContain('idx_sidebar_projects_fold');
    r.settings.set({ mcpWriteSettings: false });
    await err(chat('s1', 'idx_sidebar_projects_fold', { open: false }), 'switch_off');
  });

  it('move a chat between sidebar sections (and out), fold a section; a missing section is not found; nothing is deleted', async () => {
    r.settings.set({ uiChatSections: [{ id: 'a', name: 'Now', open: true, chatIds: ['s2'] }, { id: 'b', name: 'Later', open: true, chatIds: [] }] });
    const m = await ok(chat('s1', 'idx_chat_move', { chatId: 's2', sectionId: 'b' }));
    expect(m).toMatchObject({ changed: true });
    expect(r.settings.get().uiChatSections).toMatchObject([{ id: 'a', chatIds: [] }, { id: 'b', chatIds: ['s2'] }]);
    await ok(chat('s1', 'idx_chat_move', { chatId: 's2', sectionId: null }));
    expect(r.settings.get().uiChatSections?.flatMap((s0) => s0.chatIds)).toEqual([]);
    expect(await err(chat('s1', 'idx_chat_move', { chatId: 's2', sectionId: 'zzz' }), 'not_found')).toBeTruthy();
    await ok(chat('s1', 'idx_sidebar_fold', { id: 'a', open: false }));
    expect(r.settings.get().uiChatSections?.[0]).toMatchObject({ id: 'a', open: false });
    expect(r.app.calls.some((c) => /delete/.test(c.method))).toBe(false);
  });

  it('the Run chats and Change settings switches gate them: off is a plain refusal', async () => {
    r.settings.set({ mcpControlChats: false, mcpWriteSettings: false });
    expect(await err(chat('s1', 'idx_chat_pin', { chatId: 's2', pinned: true }), 'switch_off')).toContain('Run chats');
    expect(await err(chat('s1', 'idx_sidebar_fold', { id: 'chats', open: false }), 'switch_off')).toContain('Change settings');
    expect(sess('s2').pinned).toBe(false);
  });
});

describe('ticket 1761 a chat knows its own id: idx_about, rename with no chatId, CLI session ids, other-project guard', () => {
  let env: TestEnv; let r: Rig; let b: CliBridge; let id: CallerIdentity;
  const chat = (who: string, tool: string, a: Record<string, unknown> = {}) => b.call(tool, a, who, id.token(who), { scoped: true });
  const title = (sid: string) => r.app.sessions.find((x) => x.id === sid)!.title;
  const seed = (sid: string, pid: string, provider: string | null) => env.deps.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, archived) VALUES (?, ?, 'personal', 'claude', ?, 'idle', ?, 1, 1, 50, 0)").run(sid, pid, sid, provider);
  const said = (sid: string, text: string, by: string | undefined, mid: string) => env.deps.db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(mid, sid, 'user', JSON.stringify([{ type: 'text', text, ...(by ? { by } : {}) }]), 5);
  beforeEach(() => {
    env = makeTestEnv(); r = rig(env);
    id = new CallerIdentity(env.deps.db);
    b = new CliBridge({ ...(r.bridge as unknown as { d: ConstructorParameters<typeof CliBridge>[0] }).d, identity: id });
    for (const p of [P1, P2]) env.deps.db.prepare('INSERT OR IGNORE INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, ?, 1, 1)').run(p, p, `/tmp/nope-${p}`, 'repo');
    seed('s1', P1, 'cli-uuid-1'); seed('s2', P1, null); seed('s3', P2, null);
  });
  afterEach(() => env.cleanup());

  it('idx_about tells a chat its own id, title and project; a full-token caller gets none', async () => {
    const d = await ok(chat('s1', 'idx_about'));
    expect(d.you).toMatchObject({ chatId: 's1', title: 'Fix the login bug', projectId: P1, project: 'Alpha project' });
    expect((await ok(b.call('idx_about', {}))).you).toBeUndefined();
  });

  it('idx_chat_rename with no chatId renames the calling chat (logged with Undo)', async () => {
    const d = await ok(chat('s1', 'idx_chat_rename', { title: 'ask you' }));
    expect(d).toMatchObject({ chatId: 's1', changed: true });
    expect(title('s1')).toBe('ask you');
    expect(b.state().changes[0]).toMatchObject({ tool: 'idx_chat_rename', caller: 's1' });
    expect(await err(b.call('idx_chat_rename', { title: 'x' }), 'bad_input')).toContain('chatId');
  });

  it('a CLI session id is resolved to its chat; a wrong id tells the chat its own id', async () => {
    await ok(chat('s2', 'idx_chat_rename', { chatId: 'cli-uuid-1', title: 'by session id' }));
    expect(title('s1')).toBe('by session id');
    const m = await err(chat('s1', 'idx_chat_rename', { chatId: '2944eedb-35d4-48d4-9998-5778b98e7d6e', title: 'x' }), 'not_found');
    expect(m).toContain(CONTROL_COPY.ownIdHint('s1'));
    expect(await err(b.call('idx_chat_rename', { chatId: 'nope', title: 'x' }), 'not_found')).not.toContain('Your own chat id');
  });

  it('a chat may not change a chat of another project unless the person named it; same project and full-token callers are unchanged', async () => {
    for (const [tool, a] of [['idx_chat_rename', { chatId: 's3', title: 'x' }], ['idx_chat_pin', { chatId: 's3', pinned: true }], ['idx_chat_put_away', { chatId: 's3' }], ['idx_chat_bring_back', { chatId: 's3' }], ['idx_chat_move', { chatId: 's3', sectionId: null }], ['idx_chat_archive', { chatId: 's3' }], ['idx_chat_dismiss_error', { chatId: 's3' }], ['idx_chat_set', { chatId: 's3', model: 'm-large' }]] as Array<[string, Record<string, unknown>]>) {
      expect(await err(chat('s1', tool, a), 'not_allowed'), tool).toBe(CONTROL_COPY.otherProjectChange);
    }
    expect(title('s3')).toBe('Idle one');
    // agent text, tool-sent text and unmarked text never count
    said('s1', 'please rename idx://chat/s3', undefined, 'm1'); said('s1', 'please rename idx://chat/s3', 'agent', 'm2');
    expect(await err(chat('s1', 'idx_chat_rename', { chatId: 's3', title: 'x' }), 'not_allowed')).toBe(CONTROL_COPY.otherProjectChange);
    said('s1', 'please rename idx://chat/s3 to Gamma', 'person', 'm3');
    await ok(chat('s1', 'idx_chat_rename', { chatId: 's3', title: 'Gamma' }));
    expect(title('s3')).toBe('Gamma');
    await ok(chat('s1', 'idx_chat_rename', { chatId: 's2', title: 'same project' }));
    await ok(b.call('idx_chat_rename', { chatId: 's3', title: 'person tool' }));
    expect(title('s3')).toBe('person tool');
  });
});

describe('ticket 1789: a chat reads what the Files panel shows (list a folder, read a file, show it), read only', () => {
  let env: TestEnv; let r: Rig; let shown: Array<{ projectId: string; path: string; dir: boolean }>;
  beforeEach(() => {
    env = makeTestEnv(); r = rig(env); shown = [];
    (r.bridge as unknown as { d: { showFile: (p: { projectId: string; path: string; dir: boolean }) => void } }).d.showFile = (p) => { shown.push(p); };
  });
  afterEach(() => env.cleanup());
  const as = (chat: string | undefined, tool: string, a: Record<string, unknown>) => r.bridge.call(tool, a, chat);

  it('lists one folder of the caller\'s project: kinds, sizes, times, ignored and links; nothing written', async () => {
    const d = await ok(as('s1', 'idx_files_list', {}));
    expect(d).toMatchObject({ projectId: P1, path: '', total: 5, moreRows: 0, listedInPart: false });
    const rows = d.entries as Array<Record<string, unknown>>;
    expect(rows.map((x) => x.name)).toEqual(['src', 'README.md', 'dist', 'out.png', 'link']);
    expect(rows[2]).toMatchObject({ ignoredByGit: true });
    expect(rows[1]).toMatchObject({ kind: 'file', size: 40, modified: 6 });
    expect(rows[4]).toMatchObject({ link: { target: '/etc/hosts', outsideProject: true, broken: false } });
    expect((await ok(as('s1', 'idx_files_list', { path: 'src/' }))).entries).toMatchObject([{ path: 'src/a.ts' }]);
    expect(((await ok(as('s1', 'idx_files_list', { limit: 2 }))).entries as unknown[]).length).toBe(2);
    expect(r.app.calls.filter((c) => /write|delete|create/i.test(c.method))).toEqual([]);
  });
  it('a path that climbs out, a missing folder and a project that is not there say why, in the panel\'s words', async () => {
    await err(as('s1', 'idx_files_list', { path: '../beta' }), 'not_allowed');
    await err(as('s1', 'idx_files_list', { path: 'nope' }), 'not_found');
    await err(as('s1', 'idx_files_list', { projectId: '99999999-9999-4999-8999-999999999999' }), 'not_found');
    await err(as(undefined, 'idx_files_list', {}), 'bad_input');
    // Beta's folder is not the fake's one project root: the host refuses it (the jail), and so does the tool.
    await err(as('s3', 'idx_files_list', {}));
  });
  it('reads a file: its text, with only the key hidden; an absolute path of the project reads as the relative one', async () => {
    const d = await ok(as('s1', 'idx_file_read', { path: '/work/alpha/README.md' }));
    expect(d).toMatchObject({ kind: 'text', path: 'README.md', size: 40, truncated: false, hiddenLines: 1 });
    expect(d.text).toBe(`# Hi\nline two\nkey ${HIDDEN} oops\nlast`);
    expect(String(d.text)).not.toContain('SECRETSECRET');
  });
  it('a big file comes in part and is cut to maxChars, with the panel\'s own sentence and its charset', async () => {
    r.app.fsFiles['big.txt'] = r.app.fsFiles['big.txt']!;
    const d = await ok(as('s1', 'idx_file_read', { path: 'big.txt', maxChars: 100 }));
    expect(String(d.text).length).toBe(100);
    expect(d).toMatchObject({ truncated: true, shownBytes: 524_288, charset: 'utf16le' });
    expect(String(d.partial)).toMatch(/Showing the first/);
    await err(as('s1', 'idx_file_read', { path: 'big.txt', maxChars: 999_999 }), 'bad_input');
  });
  it('a picture or binary says it is not text; a missing file says it is gone', async () => {
    expect(await ok(as('s1', 'idx_file_read', { path: 'out.png' }))).toMatchObject({ kind: 'binary', reason: FILES.tools.copy.binary });
    expect(await err(as('s1', 'idx_file_read', { path: 'gone.md' }), 'not_found')).toBe(FILE_ERRORS.copy['not-found']);
    await err(as('s1', 'idx_file_read', { path: '' }), 'bad_input');
  });
  it('shows a file or a folder in the Files panel: only an event, and only for a path that exists', async () => {
    expect(await ok(as('s1', 'idx_file_reveal', { path: 'src/a.ts' }))).toMatchObject({ shown: true, path: 'src/a.ts' });
    expect(await ok(as('s1', 'idx_file_reveal', { path: 'src' }))).toMatchObject({ shown: true });
    expect(shown).toEqual([{ projectId: P1, path: 'src/a.ts', dir: false }, { projectId: P1, path: 'src', dir: true }]);
    await err(as('s1', 'idx_file_reveal', { path: 'src/zzz.ts' }), 'not_found');
    expect(shown.length).toBe(2);
  });
  it('is a Read-switch tool: Run chats and Act for me are not needed, and the switch turns it off', async () => {
    r.settings.set({ mcpReadTools: false });
    for (const t of ['idx_files_list', 'idx_file_read', 'idx_file_reveal']) await err(as('s1', t, { path: 'src' }), 'switch_off');
  });
});
