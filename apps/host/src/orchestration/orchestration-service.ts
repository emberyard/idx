import { randomUUID } from 'node:crypto';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { AGENT_CHOICE_LABEL } from '@idx/protocol/config';
import { pickWorkerAccount } from '@idx/protocol/config-approval-control';
import { CHAT_LINK, chatLinkMarkdown } from '@idx/protocol/config-chat-links';
import { LEAD, leadPath } from '@idx/protocol/config-lead';
import { boardCounts, childState, ORCHESTRATION, quotaGate, workerPickOrder, type GateAccount, type GateResult } from '@idx/protocol/config-orchestration';
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { failedRun } from '@idx/protocol/supervisor';
import type { EffortId, Message, OrchBoard, OrchBringIn, OrchDelegateParams, OrchDelegateResult, OrchLinks, OrchResult, OrchRow, OrchWaiting, PermissionMode, Session, SessionKind, SessionStatus } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { stricterMode } from '@idx/protocol/config-control';
import { mentionsText } from '../cli-bridge/handoff.js';
import { activityOf } from '../cli-bridge/orchestrate.js';
import { LeadNews, type LeadNewsDeps } from './lead-news.js';
import type { WorkInfo } from '../worktree/worktree-service.js';

interface Row {
  child_id: string; main_id: string; session_id: string | null; task: string; cli: string; profile_id: string; model: string | null; note: string | null;
  created_at: number; started_at: number | null; finished_at: number | null; stopped: number; result_json: string | null;
}

/** IDX-1587 (hand-off): what a lead chose for one worker besides its task. `images` and `files` are stored files already checked by the caller. */
interface ChildOpts { effort?: EffortId | undefined; mode?: string | undefined; images?: string[] | undefined; files?: string[] | undefined; /** The person already said to use an account near its limit. */ confirmed?: boolean | undefined }

type Facts = { tokensIn?: number; tokensOut?: number; model?: string; steps?: number; failedRun?: number };

/** What a worker's rows say about it. Kept until its chat moves again, so a board read does not parse hundreds of rows per worker. */
interface Read { key: string; tokens: number | undefined; facts: Facts; lastLine: string }

/** What the service needs from the rest of the host (injected, so tests need no real CLI). */
export interface OrchestrationDeps {
  db: Db;
  now: () => number;
  log: (m: string, e?: unknown) => void;
  /** The Labs switch: whether it is on at all, and the cap (children at once per main chat). */
  lab: () => { on: boolean; cap: number };
  /** ticket 1919: how many more agents the app may start on this Mac now (`Admission.free`). */
  roomFor?: (() => number) | undefined;
  session: (id: string) => Session | undefined;
  /** The newest rows of a chat, oldest first. */
  recent: (sessionId: string, limit: number) => Message[];
  /** A new chat in the main chat's project (same folder), not yet sent to. */
  createChild: (p: { projectId: string; kind: SessionKind; profileId: string; model?: string | undefined; effort?: EffortId | undefined; permissionMode: PermissionMode; title: string; meteredConsent: boolean; fromSessionId: string }) => Promise<Session>;
  /** `images`: picture files for the message (IDX-1587 hand-off: ones the person gave the lead chat). */
  send: (sessionId: string, text: string, images?: string[] | undefined) => Promise<unknown>;
  interrupt: (sessionId: string) => Promise<void>;
  /** Every account with the usage its CLI last reported. */
  accounts: () => GateAccount[];
  /** Ticket 1384: this agent is known to be missing or broken on this Mac (a worker is never started on it). */
  agentGone?: ((cli: string) => boolean) | undefined;
  /** Ticket 1387: the person switched this agent off (a worker never starts on it). */
  agentOff?: ((cli: string) => boolean) | undefined;
  /** IDX-1587: a worker's chat was just made (its row has its session id). The host gives a master chat's workers a work item here. Never throws into the start. */
  started?: ((e: { mainId: string; childId: string; sessionId: string; projectId: string; task: string; itemId: string | null }) => void) | undefined;
  /** Add a row to the main chat (the summary card). */
  post: (mainId: string, message: Message) => void;
  changed: (mainId: string) => void;
  /** ticket 1889: telling an idle lead about its workers. Absent = the lead is only shown the card. */
  tell?: Pick<LeadNewsDeps, 'on' | 'state' | 'send'> | undefined;
  /** A short briefing from the lead chat, or '' when there is nothing to add. Absent = send the task alone. */
  brief?: ((mainId: string) => string) | undefined;
  /** The lead's account is Antigravity (its own window, no tool server). */
  antigravity?: ((mainId: string) => boolean) | undefined;
  /** Where a worker's work is and how it comes back (the worker's own copy and the lead's folder). Absent in tests that need no git. */
  work?: {
    /** The folder the lead chat works in. */
    leadFolder: (mainId: string) => string;
    seal: (sessionId: string, leadFolder: string) => Promise<WorkInfo | null>;
    bringIn: (sessionId: string, leadFolder: string, opts?: { asUncommitted?: boolean }) => Promise<OrchBringIn>;
    /** A copy was wanted and could not be made, so this worker is in the project folder. */
    inProjectFolder?: (sessionId: string) => boolean;
  } | undefined;
}

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1)).trimEnd()}…`);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();

/**
 * IDX-729 (IDX-704 plan P2/P3): a main chat hands tasks to child chats. A child is an ordinary chat (any CLI, own account) in the main chat's
 * project; this service owns the link, the queue (per main chat: the Labs cap; across the Mac: `machineMax`), the quota gate, the board and
 * the result that comes back to the main chat as one summary card. Rules only: the board and the card quote the child's own rows, nothing
 * here calls a model. A child never approves anything (its approvals reach the person in the usual places), never hands work on (depth
 * `maxDepth`), and a main chat's permission mode is its ceiling. Stopping a child keeps its chat.
 */
export class OrchestrationService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private pumping = false;
  private again = false;
  /** False until the restart carry-on pass is over: a worker it is about to resume is not ended. */
  private isReady = false;
  /** Workers whose first message is still on its way. */
  private readonly starting = new Set<string>();
  private readonly lastStatus = new Map<string, SessionStatus>();
  private readonly settles = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly news: LeadNews | null;
  private readonly reads = new Map<string, Read>();

  constructor(private readonly d: OrchestrationDeps) {
    this.news = d.tell ? new LeadNews({ ...d.tell, db: d.db, log: d.log }) : null;
    this.d.db.exec('CREATE TABLE IF NOT EXISTS lead_chat (session_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL)');
    // IDX-1587 (hand-off): what the lead chose for a worker besides its task (effort, mode, files); read again when a queued worker starts.
    this.d.db.exec('CREATE TABLE IF NOT EXISTS orch_child_opts (child_id TEXT PRIMARY KEY, json TEXT NOT NULL)');
  }

  private optsOf(childId: string): ChildOpts {
    const r = this.d.db.prepare('SELECT json FROM orch_child_opts WHERE child_id = ?').get(childId) as { json: string } | undefined;
    if (!r) return {};
    try { return JSON.parse(r.json) as ChildOpts; } catch { return {}; }
  }

  /** Missing row = on. A worker chat is still blocked by depth, whatever this says. */
  leadOn(sessionId: string): boolean {
    const row = this.d.db.prepare('SELECT enabled FROM lead_chat WHERE session_id = ?').get(sessionId) as { enabled: number } | undefined;
    return row ? row.enabled === 1 : true;
  }

  setLead(sessionId: string, on: boolean): void {
    this.d.db.prepare('INSERT INTO lead_chat (session_id, enabled) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET enabled = excluded.enabled').run(sessionId, on ? 1 : 0);
    this.d.changed(sessionId);
  }

  private rows(mainId: string): Row[] {
    return this.d.db.prepare('SELECT * FROM orch_children WHERE main_id = ? ORDER BY created_at ASC, child_id ASC').all(mainId) as Row[];
  }
  private byId(childId: string): Row | undefined { return this.d.db.prepare('SELECT * FROM orch_children WHERE child_id = ?').get(childId) as Row | undefined; }
  private bySession(sessionId: string): Row | undefined { return this.d.db.prepare('SELECT * FROM orch_children WHERE session_id = ?').get(sessionId) as Row | undefined; }
  /** Running workers per lead chat in ONE query (the work list reads it once per second, never once per chat). */
  runningWorkersByMain(): Map<string, number> {
    const rows = this.d.db.prepare('SELECT main_id AS id, COUNT(*) AS n FROM orch_children WHERE started_at IS NOT NULL AND finished_at IS NULL AND stopped = 0 GROUP BY main_id').all() as Array<{ id: string; n: number }>;
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  /** IDX-1604: the Workers that run now, one query, newest cap `limit`. The lead chat is `mainId`. */
  runningChildren(limit: number): Array<{ childId: string; mainId: string; sessionId: string | null; task: string; startedAt: number }> {
    const rows = this.d.db.prepare('SELECT child_id AS childId, main_id AS mainId, session_id AS sessionId, task, started_at AS startedAt FROM orch_children WHERE started_at IS NOT NULL AND finished_at IS NULL AND stopped = 0 ORDER BY started_at ASC LIMIT ?').all(limit);
    return rows as Array<{ childId: string; mainId: string; sessionId: string | null; task: string; startedAt: number }>;
  }

  /** Workers of one lead chat that run now (the count the work list adds to the chat's helpers). */
  runningWorkers(mainId: string): number { return this.running(mainId); }
  private running(mainId?: string): number {
    // A child occupies a slot from the moment it is claimed (started_at), not only after its chat id is written.
    // Otherwise a second delegate in the same moment also sees zero running and both start.
    const sql = `SELECT COUNT(*) AS n FROM orch_children WHERE started_at IS NOT NULL AND finished_at IS NULL AND stopped = 0${mainId ? ' AND main_id = ?' : ''}`;
    return ((mainId ? this.d.db.prepare(sql).get(mainId) : this.d.db.prepare(sql).get()) as { n: number }).n;
  }

  /** The chat is a child of another (it cannot hand work on). */
  isChild(sessionId: string): boolean { return this.bySession(sessionId) !== undefined; }

  /** The main chat of a child chat, for the breadcrumb. */
  mainOf(sessionId: string): { mainId: string; childId: string; task: string } | undefined {
    const r = this.bySession(sessionId);
    return r ? { mainId: r.main_id, childId: r.child_id, task: r.task } : undefined;
  }

  private itemOf(childId: string): string | null {
    return (this.d.db.prepare('SELECT work_item_id FROM orch_child_items WHERE child_id = ?').get(childId) as { work_item_id: string } | undefined)?.work_item_id ?? null;
  }

  /** ticket 1864: the accounts a worker may be put on without being named, most left first. */
  pickOrder(): string[] {
    return workerPickOrder(this.d.accounts()).map((a) => a.id);
  }

  async delegate(p: OrchDelegateParams): Promise<OrchDelegateResult> {
    const lab = this.d.lab();
    if (!lab.on) throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.labOff);
    const main = this.d.session(p.mainId);
    if (!main || main.archived) throw new RpcError(RpcErrorCode.NotFound, ORCHESTRATION.errors.noMain);
    if (this.isChild(p.mainId)) throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.notMain);
    if (!this.leadOn(p.mainId)) throw new RpcError(RpcErrorCode.Conflict, LEAD.switchOff);
    if (p.cli === 'shell') throw new RpcError(RpcErrorCode.InvalidParams, ORCHESTRATION.errors.badCli);
    const task = p.task.trim();
    if (!task) throw new RpcError(RpcErrorCode.InvalidParams, ORCHESTRATION.errors.badTask);
    if (task.length > ORCHESTRATION.taskMax) throw new RpcError(RpcErrorCode.InvalidParams, ORCHESTRATION.errors.tooLong(ORCHESTRATION.taskMax));
    // Quota gate: the asked-for account, else the CLI's first account of the main chat's. Asks only when a window is above its threshold.
    const accounts = this.accountsFor(p.cli, p.profileId);
    // Ticket 1384: never a worker on an agent that is not installed here; the lead is told in one line and can pick another.
    if (p.cli !== 'acp' && this.d.agentOff?.(p.cli)) throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.agentOff((AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[p.cli] ?? p.cli));
    if (p.cli !== 'acp' && this.d.agentGone?.(p.cli)) throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.agentGone((AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[p.cli] ?? p.cli));
    // Without a named account: the first of the agent's accounts that can run a worker (an Antigravity account is skipped for Gemini).
    const free = accounts.filter((a) => !a.metered);
    // ticket 1864: the one with most left, never a signed-out or limit-reached one while another can run.
    const wanted = p.profileId ?? pickWorkerAccount(p.cli, workerPickOrder(free)).account?.id ?? pickWorkerAccount(p.cli, free).account?.id ?? pickWorkerAccount(p.cli, accounts).account?.id ?? main.profileId; // IDX-1821: a billed account only when it is the only one (then the gate asks)
    let gate = quotaGate(accounts, wanted, { allowMetered: p.allowMetered === true, confirmed: p.confirmQuota === true });
    // The card still says when the first account was passed over because it could not take the work.
    const usual = p.profileId ? undefined : pickWorkerAccount(p.cli, free).account?.id;
    if (gate.ok && !gate.switchedFrom && usual !== undefined && usual !== gate.profileId && !workerPickOrder(free).some((a) => a.id === usual)) gate = { ...gate, switchedFrom: usual };
    const label = (id: string): string => accounts.find((a) => a.id === id)?.label ?? id;
    if (!gate.ok) {
      const message = this.quotaMessage(accounts, gate);
      return { status: 'ask', reason: gate.reason, profileId: gate.profileId, message, ...(gate.window ? { window: gate.window } : {}), ...(gate.percent !== undefined ? { percent: gate.percent } : {}) };
    }
    const id = randomUUID();
    const note = gate.switchedFrom ? ORCHESTRATION.copy.quotaSwitched(label(gate.switchedFrom), label(gate.profileId)) : null;
    this.d.db.prepare('INSERT INTO orch_children (child_id, main_id, task, cli, profile_id, model, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, p.mainId, task, p.cli, gate.profileId, p.model ?? null, note, this.d.now());
    // IDX-1587: the work item the worker was asked to join, read when its chat exists (a queued worker starts later).
    if (p.itemId) this.d.db.prepare('INSERT OR REPLACE INTO orch_child_items (child_id, work_item_id) VALUES (?, ?)').run(id, p.itemId);
    const opts: ChildOpts = { ...(p.confirmQuota ? { confirmed: true } : {}), ...(p.effort ? { effort: p.effort } : {}), ...(p.mode ? { mode: p.mode } : {}), ...(p.images?.length ? { images: p.images } : {}), ...(p.files?.length ? { files: p.files } : {}) };
    if (Object.keys(opts).length > 0) this.d.db.prepare('INSERT OR REPLACE INTO orch_child_opts (child_id, json) VALUES (?, ?)').run(id, JSON.stringify(opts));
    await this.pump();
    const row = this.byId(id);
    if (!row) throw new RpcError(RpcErrorCode.InternalError, ORCHESTRATION.errors.gone);
    const queuedAll = this.d.db.prepare('SELECT child_id FROM orch_children WHERE session_id IS NULL AND finished_at IS NULL AND stopped = 0 ORDER BY created_at ASC, child_id ASC').all() as Array<{ child_id: string }>;
    const place = queuedAll.findIndex((q) => q.child_id === id);
    const out = this.toRow(row, this.d.now(), place >= 0 ? place : undefined);
    return { status: out.state === 'queued' ? 'queued' : 'started', row: out };
  }

  /** The accounts a worker on this agent may use. */
  private accountsFor(cli: string, profileId: string | undefined): GateAccount[] {
    const all = this.d.accounts();
    if (cli !== 'acp' || !profileId) return all.filter((a) => a.provider === cli || a.id === profileId);
    const agent = all.find((x) => x.id === profileId)?.config?.acpAgentId;
    return all.filter((a) => a.provider === 'acp' && a.config?.acpAgentId === agent);
  }

  private quotaMessage(accounts: readonly GateAccount[], gate: Extract<GateResult, { ok: false }>): string {
    const label = accounts.find((a) => a.id === gate.profileId)?.label ?? gate.profileId;
    return gate.reason === 'metered'
      ? ORCHESTRATION.copy.meteredAsk(label)
      : ORCHESTRATION.copy.quotaAsk(label, ORCHESTRATION.copy.quotaWindow[gate.window ?? ''] ?? gate.window ?? '', gate.percent ?? 0);
  }

  /** ticket 1919: the machine-wide rule; absent (tests) = room. */
  private noRoom(): boolean { return this.d.roomFor !== undefined && this.d.roomFor() <= 0; }

  /** Settles when the pass in flight, including any row added during it, has finished. */
  private pumpWait: Promise<void> = Promise.resolve();

  /** Start queued children while there is room (per main chat and across the Mac). One pass at a time; first in, first out. */
  async pump(): Promise<void> {
    // A pass already running notices the request and loops once more. This caller waits for that pass, so a re-run
    // asked in the same moment a worker finishes is started before the answer says it is still queued.
    if (this.pumping) {
      this.again = true;
      await this.pumpWait;
      if (this.again || this.pumping) await this.pump();
      return;
    }
    this.pumping = true;
    let settle: () => void = () => undefined;
    this.pumpWait = new Promise<void>((resolve) => { settle = resolve; });
    try {
      do {
        this.again = false;
        await this.pumpOnce();
      } while (this.again);
    } finally {
      this.pumping = false;
      settle();
    }
  }

  private async pumpOnce(): Promise<void> {
    {
      const lab = this.d.lab();
      if (!lab.on) return;
      for (;;) {
        const queued = this.d.db.prepare('SELECT * FROM orch_children WHERE session_id IS NULL AND finished_at IS NULL AND stopped = 0 ORDER BY created_at ASC, child_id ASC').all() as Row[];
        if (queued.length === 0 || this.running() >= ORCHESTRATION.machineMax || this.noRoom()) return;
        const next = queued.find((q) => this.running(q.main_id) < lab.cap);
        if (!next) return;
        await this.start(next);
      }
    }
  }

  private async start(r: Row): Promise<void> {
    const main = this.d.session(r.main_id);
    if (!main || main.archived) { this.finishRow(r, { outcome: 'failed', text: '', filesChanged: 0, error: ORCHESTRATION.errors.noMain, finishedAt: this.d.now() }); return; }
    const opts = this.optsOf(r.child_id);
    // A queued worker may start hours later: its account is asked again. A billed one was already allowed when it was queued.
    const accounts = this.accountsFor(r.cli, r.profile_id);
    const gate = quotaGate(accounts, r.profile_id, { allowMetered: true, confirmed: opts.confirmed === true });
    if (!gate.ok) { this.finishRow(r, { outcome: 'failed', text: '', filesChanged: 0, error: this.quotaMessage(accounts, gate), finishedAt: this.d.now() }); return; }
    if (gate.profileId !== r.profile_id) {
      const name = (id: string): string => accounts.find((a) => a.id === id)?.label ?? id;
      r = { ...r, profile_id: gate.profileId, note: ORCHESTRATION.copy.quotaSwitched(name(r.profile_id), name(gate.profileId)) };
      this.d.db.prepare('UPDATE orch_children SET profile_id = ?, note = ? WHERE child_id = ?').run(r.profile_id, r.note, r.child_id);
    }
    // A reserved slot (so two passes never start the same row): the chat id is filled in below.
    this.d.db.prepare('UPDATE orch_children SET started_at = ? WHERE child_id = ?').run(this.d.now(), r.child_id);
    this.starting.add(r.child_id);
    try {
      const mainMode = main.permissionMode ?? 'ask';
      const child = await this.d.createChild({
        projectId: main.projectId, kind: r.cli as SessionKind, profileId: r.profile_id, ...(r.model ? { model: r.model } : {}), ...(opts.effort ? { effort: opts.effort } : {}),
        // The main chat's mode is the child's ceiling: it never starts in a more permissive one. A lead may ask for a stricter one.
        permissionMode: (opts.mode ? stricterMode(opts.mode, mainMode) : mainMode) as PermissionMode, title: clip(oneLine(r.task), ORCHESTRATION.titleChars), meteredConsent: this.isMetered(r.profile_id),
        fromSessionId: r.main_id,
      });
      this.d.db.prepare('UPDATE orch_children SET session_id = ? WHERE child_id = ?').run(child.id, r.child_id);
      try { this.d.started?.({ mainId: r.main_id, childId: r.child_id, sessionId: child.id, projectId: main.projectId, task: r.task, itemId: this.itemOf(r.child_id) }); } catch (e) { this.d.log(`orchestration: started hook ${r.child_id}: ${(e as Error).message}`); }
      this.d.changed(r.main_id);
      if (this.byId(r.child_id)?.stopped === 1) return; // stopped while its chat was being made: nothing is sent
      let text = r.task;
      try {
        const brief = this.d.brief?.(r.main_id)?.trim() ?? '';
        if (brief) text = `${brief}\n\nTask:\n${r.task}`;
      } catch (e) { this.d.log(`orchestration: brief ${r.child_id}: ${(e as Error).message}`); }
      if (opts.files?.length) text = `${text}\n\n${mentionsText(opts.files)}`;
      // ticket 1758: the worker is told which chat started it and how to read it.
      const lead = chatLinkMarkdown(main.title, main.id);
      if (lead) text = `${text}\n\n${CHAT_LINK.copy.sourceLine(lead)}\n${CHAT_LINK.copy.readIt}`;
      await this.d.send(child.id, text, opts.images);
    } catch (e) {
      this.d.log(`orchestration: child ${r.child_id} could not start: ${(e as Error).message}`);
      const fresh = this.byId(r.child_id) ?? r;
      this.finishRow(fresh, { outcome: 'failed', text: '', filesChanged: 0, error: clip((e as Error).message, ORCHESTRATION.lastLineChars), finishedAt: this.d.now() });
    } finally {
      this.starting.delete(r.child_id);
    }
    this.settleSoon(r.child_id); // a send that started no turn ends here too
    this.d.changed(r.main_id);
  }

  private isMetered(profileId: string): boolean { return this.d.accounts().find((a) => a.id === profileId)?.metered === true; }

  /** Stop one child (a queued one never starts). The chat and its work stay. */
  async stop(childId: string): Promise<void> {
    const r = this.byId(childId);
    if (!r) throw new RpcError(RpcErrorCode.NotFound, ORCHESTRATION.errors.gone);
    if (r.finished_at !== null || r.stopped === 1) return;
    this.d.db.prepare('UPDATE orch_children SET stopped = 1, finished_at = ? WHERE child_id = ?').run(this.d.now(), childId);
    this.forgetNews(childId);
    if (r.session_id) {
      try { await this.d.interrupt(r.session_id); } catch (e) { this.d.log(`orchestration: stop ${childId}: ${(e as Error).message}`); }
      await this.keepStopped(r);
    }
    this.d.changed(r.main_id);
    await this.pump();
  }

  /** Stop every unfinished worker of one chat. Does not start the next queued one. */
  async stopAll(mainId: string): Promise<void> {
    const rows = this.rows(mainId).filter((r) => r.finished_at === null && r.stopped === 0);
    if (rows.length === 0) return;
    const now = this.d.now();
    // All of them are marked before anything is waited for: no queued one can start and no late result can land on a stopped row.
    for (const r of rows) {
      this.d.db.prepare('UPDATE orch_children SET stopped = 1, finished_at = ? WHERE child_id = ?').run(now, r.child_id);
      this.forgetNews(r.child_id);
    }
    const ran = rows.filter((r) => r.session_id);
    // Every chat is told to stop at once; saving the copies (which can take a while) comes after.
    await Promise.all(ran.map(async (r) => {
      try { await this.d.interrupt(r.session_id!); } catch (e) { this.d.log(`orchestration: stop all ${r.child_id}: ${(e as Error).message}`); }
    }));
    for (const r of ran) await this.keepStopped(r);
    this.d.changed(mainId);
  }

  private readonly seals = new Map<string, Promise<WorkInfo | null>>();

  /** One save of a worker's copy at a time: a second caller gets the same answer instead of a second git commit on the same folder. */
  private seal(r: Row): Promise<WorkInfo | null> {
    const work = this.d.work;
    if (!work) return Promise.resolve(null);
    let running = this.seals.get(r.child_id);
    if (!running) {
      running = work.seal(r.session_id!, work.leadFolder(r.main_id)).finally(() => { this.seals.delete(r.child_id); });
      this.seals.set(r.child_id, running);
    }
    return running;
  }

  /** A stopped worker keeps what it had done: its copy is saved to its branch and the card offers it. The lead is not messaged. */
  private async keepStopped(r: Row): Promise<void> {
    let result = this.resultFor(r, 'stopped');
    try {
      const info = await this.seal(r);
      if (info) result = { ...result, filesChanged: info.files.length, branch: info.branch, folder: info.folder, base: info.base, files: info.files.slice(0, 500) };
    } catch (e) { this.d.log(`orchestration: could not save ${r.child_id}'s work: ${(e as Error).message}`); }
    const fresh = this.byId(r.child_id);
    if (fresh?.stopped === 1) this.finishRow(fresh, result, false); // else it was given a new message meanwhile
  }

  /** The person stopped or archived the lead: workers still waiting for a slot never start. Running ones are left to work. */
  cancelQueued(mainId: string): void {
    const rows = this.rows(mainId).filter((r) => r.session_id === null && r.finished_at === null && r.stopped === 0);
    for (const r of rows) {
      this.d.db.prepare('UPDATE orch_children SET stopped = 1, finished_at = ? WHERE child_id = ?').run(this.d.now(), r.child_id);
      this.forgetNews(r.child_id);
    }
    if (rows.length > 0) this.d.changed(mainId);
  }

  private forgetNews(childId: string): void {
    this.news?.drop(childId, 'end');
    this.news?.drop(childId, 'needs');
  }

  /** ticket 1889: the lead listed its workers itself, so it needs no message about them. */
  leadRead(mainId: string): void { this.news?.read(mainId); }

  /** The same task again, as a new worker. Caps and the per-chat switch still apply. `ok` is the person's own click on a question it asked. */
  rerun(childId: string, ok: { confirmQuota?: boolean | undefined; allowMetered?: boolean | undefined } = {}): Promise<OrchDelegateResult> {
    const r = this.byId(childId);
    if (!r) throw new RpcError(RpcErrorCode.NotFound, ORCHESTRATION.errors.gone);
    const opts = this.optsOf(r.child_id);
    return this.delegate({ mainId: r.main_id, task: r.task, cli: r.cli as SessionKind, profileId: r.profile_id, ...(ok.confirmQuota ? { confirmQuota: true } : {}), ...(ok.allowMetered ? { allowMetered: true } : {}), ...(r.model ? { model: r.model } : {}), ...(opts.effort ? { effort: opts.effort } : {}), ...(opts.mode ? { mode: opts.mode } : {}), ...(this.itemOf(r.child_id) ? { itemId: this.itemOf(r.child_id)! } : {}) });
  }

  /** A note for a worker that has a chat. A queued worker has not started. */
  async note(childId: string, text: string, attach?: { images?: string[] | undefined; files?: string[] | undefined }, byLead = false): Promise<void> {
    const r = this.byId(childId);
    if (!r) throw new RpcError(RpcErrorCode.NotFound, ORCHESTRATION.errors.gone);
    const body = text.trim();
    if (!r.session_id || !body) throw new RpcError(RpcErrorCode.Conflict, LEAD.notStarted);
    // A lead's note that would wake a finished worker takes a slot like a new one. The person's own note never waits.
    if (byLead && r.finished_at !== null && (this.running() >= ORCHESTRATION.machineMax || this.running(r.main_id) >= this.d.lab().cap || this.noRoom())) {
      throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.noRoomToWake);
    }
    await this.d.send(r.session_id, attach?.files?.length ? `${body}\n\n${mentionsText(attach.files)}` : body, attach?.images?.length ? attach.images : undefined);
    this.d.changed(r.main_id);
  }

  /**
   * The session service tells us when a chat's status changes. A child's turn ending is its result: done, failed, or idle (stopped or cut
   * off, after a short settle). Working again after a result reopens it, a stopped one included.
   */
  statusChanged(sessionId: string, status: SessionStatus): void {
    this.news?.moved(sessionId); // ticket 1889: a lead that just went idle can be told
    const r = this.bySession(sessionId);
    if (!r) return;
    const was = this.lastStatus.get(sessionId);
    this.lastStatus.set(sessionId, status);
    const busy = status === 'working' || status === 'needs_you';
    // After a Stop, only a turn that starts afresh counts: the stopped turn's own late reports change nothing.
    if (r.stopped === 1 && (!busy || was === 'working' || was === 'needs_you')) return;
    try {
      if (busy && r.finished_at !== null) {
        this.d.db.prepare('UPDATE orch_children SET finished_at = NULL, result_json = NULL, stopped = 0 WHERE child_id = ?').run(r.child_id);
        this.news?.drop(r.child_id, 'end', true);
      }
      if (status === 'needs_you') this.noteNeedsYou(r);
      else { this.noted.delete(r.child_id); this.news?.drop(r.child_id, 'needs'); }
      if ((status === 'done' || status === 'error') && r.finished_at === null) this.end(r, status === 'done' ? 'done' : 'failed');
      else {
        if (status === 'idle' && r.finished_at === null) this.settleSoon(r.child_id);
        this.d.changed(r.main_id);
      }
    } catch (e) { this.d.log(`orchestration: status ${sessionId}: ${(e as Error).message}`); }
  }

  /** The restart carry-on pass is over: whatever it did not resume has ended. Nothing is sent to a lead at launch; the cards are posted. */
  ready(): void {
    this.isReady = true;
    this.reconcile(undefined, false);
    void this.pump();
  }

  private settleSoon(childId: string): void {
    clearTimeout(this.settles.get(childId));
    const t = setTimeout(() => { this.settles.delete(childId); this.reconcile(childId); }, ORCHESTRATION.idleSettleMs);
    t.unref?.();
    this.settles.set(childId, t);
  }

  /** Every started, unfinished worker whose chat runs no turn gets its final state, so it frees its slot. */
  private reconcile(childId?: string, tell = true): void {
    if (!this.isReady) return;
    try {
      const open = this.d.db.prepare('SELECT * FROM orch_children WHERE session_id IS NOT NULL AND finished_at IS NULL AND stopped = 0').all() as Row[];
      for (const r of open) {
        if ((childId !== undefined && r.child_id !== childId) || this.starting.has(r.child_id)) continue;
        const s = this.d.session(r.session_id!);
        const status = !s || s.archived ? 'idle' : s.status;
        if (status === 'working' || status === 'needs_you') continue;
        this.end(r, status === 'done' ? 'done' : status === 'error' ? 'failed' : 'stopped', tell);
      }
    } catch (e) { this.d.log(`orchestration: reconcile: ${(e as Error).message}`); }
  }

  private end(r: Row, outcome: OrchResult['outcome'], tell = true): void {
    if (this.d.work && r.session_id) void this.finishWithWork(r, outcome, tell);
    else { this.finishRow(r, this.resultFor(r, outcome), tell); void this.pump(); }
  }

  /** Workers we already told the lead about, so one wait posts one notice. Cleared when the worker moves on. */
  private readonly noted = new Set<string>();

  private noteNeedsYou(r: Row): void {
    if (this.noted.has(r.child_id)) return;
    this.noted.add(r.child_id);
    this.news?.add(r.main_id, { childId: r.child_id, kind: 'needs', task: clip(oneLine(r.task), ORCHESTRATION.titleChars), sessionId: r.session_id });
    try {
      this.d.post(r.main_id, {
        id: `worker-needs:${r.child_id}:${this.d.now()}`, sessionId: r.main_id, role: 'system', ts: this.d.now(),
        parts: [{
          type: 'notice', kind: 'info', title: LEAD.needsYouTitle, tone: 'warning',
          ...(r.session_id ? { linkSessionId: r.session_id } : {}),
        }],
      });
    } catch (e) { this.d.log(`orchestration: needs-you notice ${r.child_id}: ${(e as Error).message}`); }
  }

  private readonly sealing = new Set<string>();

  /** Put the worker's unsaved work on its branch first, so the card names the real files and the branch holds everything. */
  private async finishWithWork(r: Row, outcome: OrchResult['outcome'], tell = true): Promise<void> {
    if (this.sealing.has(r.child_id)) return;
    this.sealing.add(r.child_id);
    try {
      let result = this.resultFor(r, outcome);
      try {
        const info = await this.seal(r);
        if (info) result = { ...result, filesChanged: info.files.length, branch: info.branch, folder: info.folder, base: info.base, files: info.files.slice(0, 500) };
      } catch (e) { this.d.log(`orchestration: could not save ${r.child_id}'s work: ${(e as Error).message}`); }
      const fresh = this.byId(r.child_id);
      // Stopped, or reopened by a new message, while the work was being saved: the old result no longer applies.
      const status = this.d.session(r.session_id!)?.status;
      if (!fresh || fresh.finished_at !== null || fresh.stopped === 1 || status === 'working' || status === 'needs_you') return;
      this.finishRow(fresh, result, tell);
    } catch (e) { this.d.log(`orchestration: finish ${r.child_id}: ${(e as Error).message}`); } finally {
      this.sealing.delete(r.child_id);
      void this.pump();
    }
  }

  /**
   * Merge a finished worker's branch into the lead's folder (never a push), then remove the worker's copy. A conflict or unsaved work in the
   * way stops it with nothing changed. The outcome is kept on the result so the card and `idx_workers` say it was done.
   */
  async bringIn(childId: string, asUncommitted?: boolean): Promise<OrchBringIn> {
    const r = this.byId(childId);
    if (!r) throw new RpcError(RpcErrorCode.NotFound, ORCHESTRATION.errors.gone);
    const result = r.result_json ? (JSON.parse(r.result_json) as OrchResult) : undefined;
    if (!result || !r.session_id || !this.d.work) throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.noResult);
    if (!result.branch) throw new RpcError(RpcErrorCode.Conflict, ORCHESTRATION.errors.noBranch);
    const out = await this.d.work.bringIn(r.session_id, this.d.work.leadFolder(r.main_id), asUncommitted ? { asUncommitted: true } : undefined);
    if (out.ok) {
      const next: OrchResult = { ...result, broughtIn: { at: this.d.now(), files: out.files.slice(0, 500), copyRemoved: out.copyRemoved } };
      this.d.db.prepare('UPDATE orch_children SET result_json = ? WHERE child_id = ?').run(JSON.stringify(next), childId);
      this.d.changed(r.main_id);
    }
    return out;
  }

  /** The result is the child's own last answer, quoted, plus what it changed. No model summary. */
  private resultFor(r: Row, outcome: OrchResult['outcome']): OrchResult {
    const rows = r.session_id ? this.d.recent(r.session_id, ORCHESTRATION.scan.result) : [];
    const lastText = [...rows].reverse().find((m) => m.role === 'assistant' && textOf(m) !== '');
    const files = new Set<string>();
    for (const m of rows) for (const p of m.parts) if (p.type === 'files_changed') for (const f of p.files) files.add(f.path);
    const err = r.session_id ? this.d.session(r.session_id)?.lastError : undefined;
    return {
      outcome, text: lastText ? clip(textOf(lastText), ORCHESTRATION.resultTextChars) : '', filesChanged: files.size,
      ...(outcome === 'failed' && err ? { error: clip(oneLine(err), ORCHESTRATION.lastLineChars) } : {}), finishedAt: this.d.now(),
    };
  }

  /** `tell`: the lead chat is told (a message it pays for). The card is posted either way. */
  private finishRow(r: Row, result: OrchResult, tell = true): void {
    this.d.db.prepare('UPDATE orch_children SET finished_at = ?, result_json = ? WHERE child_id = ?').run(result.finishedAt, JSON.stringify(result), r.child_id);
    this.postCard(this.byId(r.child_id) ?? r, result);
    this.news?.drop(r.child_id, 'needs', true);
    if (tell) this.news?.add(r.main_id, { childId: r.child_id, kind: 'end', task: clip(oneLine(r.task), ORCHESTRATION.titleChars), failed: result.outcome === 'failed', stopped: result.outcome === 'stopped', said: result.text || result.error, sessionId: r.session_id });
    this.d.changed(r.main_id);
  }

  /** The summary card in the main chat: a quiet notice row carrying the child's answer, marked as coming from a child. */
  private postCard(r: Row, result: OrchResult): void {
    try {
      const c = ORCHESTRATION.copy;
      const task = clip(oneLine(r.task), ORCHESTRATION.titleChars);
      this.d.post(r.main_id, {
        id: `child-result:${randomUUID()}`, sessionId: r.main_id, role: 'system', ts: this.d.now(),
        parts: [{
          type: 'notice', kind: 'info', title: c.cardTitle(c.state[result.outcome] ?? result.outcome, task), tone: result.outcome === 'failed' ? 'warning' : 'info',
          detail: result.text || result.error || (result.outcome === 'stopped' ? c.cardStoppedNoText : c.cardNoText),
          ...(r.session_id ? { linkSessionId: r.session_id, linkLabel: c.cardOpen } : {}),
          childResult: {
            childId: r.child_id, outcome: result.outcome, cli: r.cli, model: r.model, filesChanged: result.filesChanged,
            ...(result.branch ? { branch: result.branch } : {}),
            ...(result.files ? { files: result.files.slice(0, c.cardFilesKept).map((f) => f.path) } : {}),
          },
        }],
      });
    } catch (e) { this.d.log(`orchestration: card failed: ${(e as Error).message}`); }
  }

  private lastLine(rows: readonly Message[]): string {
    const m = [...rows].reverse().find((x) => x.role === 'assistant' && textOf(x) !== '');
    return m ? clip(oneLine(textOf(m)), ORCHESTRATION.lastLineChars) : '';
  }

  /** IDX-1574: what the worker's own rows say about it: tokens, the model that answered, steps taken, the failed run at the end of the turn and its last line. Reported or absent, never guessed. */
  private readOf(r: Row, s: Session | undefined): Read {
    if (!r.session_id) return { key: '', tokens: undefined, facts: {}, lastLine: '' };
    const key = s ? `${r.session_id}:${s.status}:${s.lastEventAt}:${r.finished_at}` : '';
    const held = this.reads.get(r.child_id);
    if (key && held?.key === key) return held;
    const rows = this.d.recent(r.session_id, ORCHESTRATION.scan.tokens);
    let sum = 0; let tin = 0; let tout = 0; let model: string | undefined; let steps = 0;
    for (const m of rows) for (const p of m.parts) {
      if (p.type === 'usage') { sum += Math.max(0, p.totalTokens); tin += p.inputTokens; tout += p.outputTokens; if (p.model) model = p.model; }
      else if (p.type === 'tool_use') steps += 1;
    }
    const run = failedRun(rows).run;
    const read: Read = {
      key, tokens: sum > 0 ? sum : undefined, lastLine: this.lastLine(rows.slice(-ORCHESTRATION.scan.lastLine)),
      facts: { ...(tin > 0 ? { tokensIn: tin } : {}), ...(tout > 0 ? { tokensOut: tout } : {}), ...(model ? { model } : {}), ...(steps > 0 ? { steps } : {}), ...(run > 0 ? { failedRun: run } : {}) },
    };
    if (key) this.reads.set(r.child_id, read);
    return read;
  }

  private toRow(r: Row, now: number, ahead?: number): OrchRow {
    const s = r.session_id ? this.d.session(r.session_id) : undefined;
    const result = r.result_json ? (JSON.parse(r.result_json) as OrchResult) : undefined;
    const state = childState({
      queued: r.session_id === null && r.finished_at === null, stopped: r.stopped === 1,
      finished: r.finished_at !== null ? (result?.outcome ?? 'done') : null,
      status: s?.status ?? null, lastEventAt: s?.lastEventAt ?? r.started_at ?? r.created_at, now,
    });
    const { tokens, facts, lastLine } = this.readOf(r, s);
    const folderLine = r.session_id && this.d.work?.inProjectFolder?.(r.session_id) ? WORKTREE_TASK.copy.inProjectFolder : '';
    const doing = (state === 'working' || state === 'needs_you' || state === 'stuck') && r.session_id
      ? (folderLine || s?.activity?.step || activityOf(this.d.recent(r.session_id, ORCHESTRATION.scan.lastLine)))
      : undefined;
    return {
      childId: r.child_id, ...(r.session_id ? { sessionId: r.session_id } : {}), mainId: r.main_id, task: r.task, cli: r.cli as SessionKind, profileId: r.profile_id, model: facts.model ?? r.model,
      state, createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
      lastLine: state === 'stuck' ? ORCHESTRATION.copy.stuckLine(Math.round((now - (s?.lastEventAt ?? now)) / ORCHESTRATION.minuteMs)) : lastLine || (result?.error ?? ''),
      ...(ahead !== undefined ? { ahead } : {}),
      ...(ahead !== undefined && this.running(r.main_id) < this.d.lab().cap && this.noRoom() ? { waitingRoom: true } : {}), ...(tokens !== undefined ? { tokens } : {}), ...(r.note ? { note: r.note } : {}), ...(result ? { result } : {}),
      ...(doing ? { doing } : {}),
      ...(facts.tokensIn !== undefined ? { tokensIn: facts.tokensIn } : {}), ...(facts.tokensOut !== undefined ? { tokensOut: facts.tokensOut } : {}),
      ...(facts.steps !== undefined ? { steps: facts.steps } : {}), ...(facts.failedRun !== undefined && (state === 'working' || state === 'stuck') ? { failedRun: facts.failedRun } : {}),
      ...(s ? { lastActivityAt: s.lastEventAt } : {}), ...(s?.chatOptions?.effort ? { effort: s.chatOptions.effort } : {}),
    };
  }

  board(mainId: string): OrchBoard {
    const now = this.d.now();
    const all = this.rows(mainId).slice(-ORCHESTRATION.boardMax);
    const queuedAll = this.d.db.prepare('SELECT child_id FROM orch_children WHERE session_id IS NULL AND finished_at IS NULL AND stopped = 0 ORDER BY created_at ASC, child_id ASC').all() as Array<{ child_id: string }>;
    const rows = all.map((r) => this.toRow(r, now, r.session_id === null && r.finished_at === null ? queuedAll.findIndex((q) => q.child_id === r.child_id) : undefined));
    const reported = rows.flatMap((r) => (r.tokens !== undefined ? [r.tokens] : []));
    const session = this.d.session(mainId);
    const path = session ? leadPath(session.kind, this.d.antigravity?.(mainId) === true) : { via: 'tools' as const, cannot: null };
    return {
      mainId, perMain: this.d.lab().cap, rows, tokens: reported.length > 0 ? reported.reduce((a, b) => a + b, 0) : null,
      leadOn: this.leadOn(mainId), via: path.via, cannot: path.cannot, child: this.isChild(mainId),
    };
  }

  /** Queued workers, and workers already needing you. Newest first. A working child is left out. */
  waiting(): OrchWaiting {
    const now = this.d.now();
    const queuedAll = this.d.db.prepare('SELECT child_id FROM orch_children WHERE session_id IS NULL AND finished_at IS NULL AND stopped = 0 ORDER BY created_at ASC, child_id ASC').all() as Array<{ child_id: string }>;
    const live = this.d.db.prepare('SELECT * FROM orch_children WHERE finished_at IS NULL AND stopped = 0').all() as Row[];
    const rows: OrchWaiting['rows'] = [];
    for (const r of live) {
      const ahead = r.session_id === null ? queuedAll.findIndex((q) => q.child_id === r.child_id) : undefined;
      const row = this.toRow(r, now, ahead === undefined || ahead < 0 ? undefined : ahead);
      if (row.state !== 'queued' && row.state !== 'needs_you') continue;
      const main = this.d.session(r.main_id);
      if (!main) continue;
      rows.push({
        childId: row.childId, mainId: row.mainId, ...(row.sessionId ? { sessionId: row.sessionId } : {}),
        projectId: main.projectId, task: row.task, state: row.state, createdAt: row.createdAt,
        ...(row.ahead !== undefined ? { ahead: row.ahead } : {}),
      });
    }
    rows.sort((a, b) => b.createdAt - a.createdAt || (a.childId < b.childId ? -1 : a.childId > b.childId ? 1 : 0));
    return { rows: rows.slice(0, ATTENTION_INBOX.waitingCap) };
  }

  /** Every started worker and the chat that leads it, newest first. One read of the table; no chat rows are scanned. */
  links(): OrchLinks {
    const rows = this.d.db.prepare('SELECT child_id, main_id, session_id, task FROM orch_children WHERE session_id IS NOT NULL ORDER BY created_at DESC, child_id DESC LIMIT ?').all(ORCHESTRATION.linksMax) as Array<{ child_id: string; main_id: string; session_id: string; task: string }>;
    return { rows: rows.map((r) => ({ childId: r.child_id, mainId: r.main_id, sessionId: r.session_id, task: clip(oneLine(r.task), ORCHESTRATION.linkTaskChars) })) };
  }

  /** The stored result of one child (or its live row while it works). Read-only. */
  collect(childId: string): OrchRow {
    const r = this.byId(childId);
    if (!r) throw new RpcError(RpcErrorCode.NotFound, ORCHESTRATION.errors.gone);
    return this.toRow(r, this.d.now());
  }

  /** Counts for the main chat's row, in the same words as the board. */
  summaryOf(mainId: string): ReturnType<typeof boardCounts> {
    return boardCounts(this.board(mainId).rows.map((x) => x.state));
  }

  /** A timer: starts queued children that now fit and tells windows when a child turned Stuck (a pure time change). */
  start_(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { this.reconcile(); void this.pump(); this.stuckSweep(); this.news?.sweep(); }, ORCHESTRATION.stuckCheckMs);
    this.timer.unref?.();
  }
  stop_(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const t of this.settles.values()) clearTimeout(t);
    this.settles.clear();
    this.news?.close();
  }

  private stuckWas = new Set<string>();
  private stuckSweep(): void {
    const now = this.d.now();
    const live = this.d.db.prepare('SELECT * FROM orch_children WHERE session_id IS NOT NULL AND finished_at IS NULL AND stopped = 0').all() as Row[];
    const nowStuck = new Set<string>();
    for (const r of live) {
      const s = this.d.session(r.session_id!);
      if (s && childState({ queued: false, stopped: false, finished: null, status: s.status, lastEventAt: s.lastEventAt, now }) === 'stuck') nowStuck.add(r.child_id);
    }
    for (const r of live) if (nowStuck.has(r.child_id) !== this.stuckWas.has(r.child_id)) this.d.changed(r.main_id);
    this.stuckWas = nowStuck;
  }
}
