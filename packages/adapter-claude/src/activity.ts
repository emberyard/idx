import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { classifyUserText } from '@idx/protocol/cli-markup';
import { AGENT_ACTIVITY, BACKGROUND_REPLY, CLEARED_ROW, CLI_MARKUP, COMPACT_ROW, CROSS_ORG_NOTE, WORKFLOW_ROWS, WRITES_LOST } from '@idx/protocol/config';
import type { ActivityShape, NoticePartShape, TaskPartShape, TaskStatusShape, WorkflowFactsShape } from '@idx/protocol/driver';
import { mergeWorkflow, workflowFromInput, workflowFromResult } from './workflow.js';

/**
 * IDX-62: what the terminal shows about agent activity, translated from the SDK's system messages: subagent and
 * background tasks (task_* and background_tasks_changed), compaction, API retries, usage limits, hook messages and
 * informational lines. Pure apart from the clock; the driver turns the events into persisted messages.
 */
export type ActivityEvent =
  /** Upsert of the `task:<taskId>` system message. */
  | { kind: 'task'; part: TaskPartShape }
  /** A notice row. `deferred` (SessionStart hooks) waits for the next prompt, so a restart does not add rows. */
  | { kind: 'notice'; id: string; part: NoticePartShape; deferred?: boolean }
  | { kind: 'activity'; activity: ActivityShape }
  /** A compaction finished (the context meter is stale). */
  | { kind: 'compacted' }
  /** IDX-1886: the CLI said the turn is still going (a tool's heartbeat or a helper's retry). Nothing is stored. */
  | { kind: 'alive' };

type Obj = Record<string, unknown>;
/** IDX-1404: how many recent calls' sentences are kept to name the tasks they start (a task starts right after its call). */
const PURPOSES_KEPT = 200;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;
// Hook and informational text is written for a terminal: colour codes are dropped, the words kept.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;
const str = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const clean = v.replace(ANSI, '');
  return clean.length > 0 ? clean : undefined;
};
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const firstLine = (s: string): string => s.trim().split('\n')[0] ?? '';
/** FNV-1a over the text: a short stable id (no crypto needed, collisions only merge identical-looking rows). */
function stableKey(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** SDK task_updated / task_notification status → IDX TaskStatus. */
function taskStatus(s: unknown): TaskStatusShape | undefined {
  switch (s) {
    case 'pending': case 'running': case 'paused': return 'running';
    case 'completed': return 'completed';
    case 'failed': return 'failed';
    case 'killed': case 'stopped': return 'stopped';
    default: return undefined;
  }
}

const LIMIT_LABEL: Record<string, string> = {
  five_hour: '5-hour limit', seven_day: 'weekly limit', seven_day_opus: 'weekly Opus limit',
  seven_day_sonnet: 'weekly Sonnet limit', seven_day_overage_included: 'weekly limit', overage: 'extra usage',
};

/** What a hook said, the way the terminal shows it: its systemMessage, a block, or a failure. */
function hookNotice(m: Obj): NoticePartShape | undefined {
  const event = str(m.hook_event) ?? 'Hook';
  const name = str(m.hook_name) ?? event;
  const stderr = str(m.stderr)?.trim();
  let out: Obj | undefined;
  try {
    const parsed: unknown = JSON.parse(str(m.output) ?? str(m.stdout) ?? '');
    if (isObj(parsed)) out = parsed;
  } catch { /* plain-text hook output is context for Claude, not shown (same as the terminal) */ }
  const max = AGENT_ACTIVITY.noticeDetailMaxChars;
  const reason = str(out?.reason) ?? str(out?.stopReason);
  if (m.exit_code === 2 || out?.decision === 'block' || out?.continue === false) {
    const detail = reason ?? stderr;
    return { type: 'notice', kind: 'hook', tone: 'warning', title: `Blocked by ${event} hook`, ...(detail ? { detail: clip(`${name}\n${detail}`, max) } : { detail: name }) };
  }
  const sys = str(out?.systemMessage);
  // IDX-146: a markdown heading ("# claude-mem status") is a title, not raw '#'.
  if (sys) return { type: 'notice', kind: 'hook', tone: 'info', title: clip(firstLine(sys).replace(/^#{1,6}\s+/, ''), AGENT_ACTIVITY.taskSummaryMaxChars), detail: clip(`${name}\n${sys}`, max) };
  if (m.outcome === 'error') {
    return { type: 'notice', kind: 'hook', tone: 'error', title: `${event} hook error`, detail: clip(`${name}${stderr ? `\n${stderr}` : ''}`, max) };
  }
  return undefined;
}

/** ticket 1651: the CLI's "<Event>[:<matcher>] says: <output>" informational line for a hook. */
const HOOK_SAYS = /^((?:SessionStart|SessionEnd|Setup|UserPromptSubmit|PreToolUse|PostToolUse|Stop|SubagentStop|PreCompact|Notification)(?::[\w.-]+)?) says: ([\s\S]*)$/;
/** ticket 1651: hook output with the CLI's own wrapper tags removed (`<persisted-output>`, `<system-reminder>`…). */
const stripHookTags = (s: string): string => s.replace(/<\/?[a-z][\w-]*(?:\s[^>]*)?>/gi, '').trim();

/** IDX-1564: the CLI's reason for a failed compaction in plain words; an unknown reason is shown as the CLI said it. */
const failedDetail = (reason: string | undefined): string | undefined => (reason === undefined ? undefined : COMPACT_ROW.failedReasons.find((r) => r.match.test(reason))?.text ?? reason);

export class ActivityMapper {
  readonly #now: () => number;
  readonly #tasks = new Map<string, TaskPartShape>();
  /** Ambient / skip_transcript tasks: never shown. */
  readonly #hidden = new Set<string>();
  /** IDX-237: a Workflow call's declared facts by tool_use id, and a result's facts that arrived before its task started, by task id. */
  readonly #wfCalls = new Map<string, WorkflowFactsShape>();
  /** IDX-1404: tool call id → the agent's own sentence for it (newest `PURPOSES_KEPT`). */
  readonly #purposes = new Map<string, string>();
  readonly #wfPending = new Map<string, WorkflowFactsShape>();
  /** IDX-1886: a retrying helper, by the Agent call it runs under: its task and the line it had before. */
  readonly #retrying = new Map<string, { taskId: string; summary: string | undefined }>();
  /** IDX-342: tasks whose line is model-written; a later step description never overwrites it (a new summary replaces it). */
  readonly #modelLine = new Set<string>();
  #activity: ActivityShape['kind'] = 'none';
  /** Last limit state per window, so only changes become rows. */
  readonly #limits = new Map<string, string>();
  /** Hook systemMessages already shown: the CLI repeats them as "<hook> says: …" informational lines. */
  readonly #hookMessages = new Set<string>();

  /**
   * `scope` (the IDX chat id) keeps hook row ids unique per chat: SessionStart rows are keyed by their content, which
   * is the same in every chat, and message ids are global (a second chat's rows used to fail with an id collision).
   */
  constructor(now: () => number, scope = '') { this.#now = now; this.#scope = scope; }
  readonly #scope: string;

  /** Undefined = not an activity message (the transcript mapper handles it). */
  handle(msg: SDKMessage): ActivityEvent[] | undefined {
    const m = msg as unknown as Obj;
    if (m.type === 'rate_limit_event') return this.#rateLimit(m);
    if (m.type === 'tool_progress') return this.#toolProgress(m);
    if (m.type === 'conversation_reset') return this.#cleared(m);
    if (m.type !== 'system') return undefined;
    switch (m.subtype) {
      case 'task_started': return this.#taskStarted(m);
      case 'task_progress': return this.#taskProgress(m);
      case 'task_updated': return this.#taskUpdated(m);
      case 'task_notification': return this.#taskNotification(m);
      case 'background_tasks_changed': return this.#backgroundLevel(m);
      case 'session_writes_lost': return this.#writesLost(m);
      case 'compact_boundary': return this.#compacted(m);
      case 'status': return this.#status(m);
      case 'api_retry': return this.#retry(m);
      case 'hook_response': {
        const part = hookNotice(m);
        if (!part) return [];
        if (part.tone === 'info') this.#hookMessages.add(part.title);
        // A SessionStart notice that says the same thing as last launch is the same row (upserted, not added again).
        const id = m.hook_event === 'SessionStart' ? `hook:${this.#scope}:${stableKey(`${str(m.hook_name) ?? ''}\n${part.title}\n${part.detail ?? ''}`)}` : `hook:${this.#scope}:${str(m.hook_id) ?? str(m.uuid) ?? this.#now()}`;
        return [{ kind: 'notice', id, part, ...(m.hook_event === 'SessionStart' ? { deferred: true } : {}) }];
      }
      case 'informational': {
        // 'info' renders only in the terminal's transcript mode; the rest is shown there inline.
        const content = str(m.content);
        // IDX-1660: the CLI's cross-organization thinking notice is one calm row in IDX's words, whatever level it comes at.
        if (content && CROSS_ORG_NOTE.match.test(content)) {
          return [{ kind: 'notice', id: `${CROSS_ORG_NOTE.idPrefix}${this.#scope}:${str(m.uuid) ?? this.#now()}`, part: { type: 'notice', kind: 'info', tone: 'info', title: CROSS_ORG_NOTE.title, detail: CROSS_ORG_NOTE.detail } }];
        }
        if (!content || m.level === 'info') return [];
        const hookSays = HOOK_SAYS.exec(content);
        const said = hookSays?.[2] ?? /^\S+ says: ([\s\S]*)$/.exec(content)?.[1];
        if (said !== undefined && this.#hookMessages.has(clip(firstLine(said).replace(/^#{1,6}\s+/, ''), AGENT_ACTIVITY.taskSummaryMaxChars))) return [];
        // ticket 1651: "SessionStart:compact says: <persisted-output>…" is a hook's output, not a notice: one quiet hook row,
        // never raw tags. A body that is only hidden tags says nothing, so the row names the hook.
        if (hookSays) {
          const event = hookSays[1]!;
          const body = stripHookTags(hookSays[2]!);
          const title = body ? clip(firstLine(body).replace(/^#{1,6}\s+/, ''), AGENT_ACTIVITY.taskSummaryMaxChars) : `${event} hook`;
          const id = `hook:${this.#scope}:${stableKey(`${event}\n${title}\n${body}`)}`;
          return [{ kind: 'notice', id, part: { type: 'notice', kind: 'hook', tone: 'info', title, detail: clip(`${event}${body ? `\n${body}` : ''}`, AGENT_ACTIVITY.noticeDetailMaxChars) },
            ...(event.startsWith('SessionStart') ? { deferred: true } : {}) }];
        }
        return [{ kind: 'notice', id: `info:${str(m.uuid) ?? this.#now()}`, part: {
          type: 'notice', kind: 'info', title: clip(firstLine(content), AGENT_ACTIVITY.taskSummaryMaxChars),
          ...(content.includes('\n') ? { detail: clip(content, AGENT_ACTIVITY.noticeDetailMaxChars) } : {}),
          tone: m.level === 'warning' ? 'warning' : 'info',
        } }];
      }
      case 'local_command_output': {
        // IDX-144: a local slash command's output (/cost, /model…): a calm line, never raw tags; /compact's own
        // "Compacted" is said by the compaction notice already.
        const content = str(m.content);
        if (!content) return [];
        const cli = classifyUserText(content.includes('<') ? content : `<${CLI_MARKUP.localStdout}>${content}</${CLI_MARKUP.localStdout}>`);
        if (cli.kind !== 'notice') return [];
        return [{ kind: 'notice', id: `local:${str(m.uuid) ?? this.#now()}`, part: {
          type: 'notice', kind: 'info', title: cli.title, ...(cli.detail ? { detail: clip(cli.detail, AGENT_ACTIVITY.noticeDetailMaxChars) } : {}),
          ...(cli.tone === 'error' ? { tone: 'error' as const } : {}),
        } }];
      }
      case 'model_refusal_fallback': return this.#refusal(m, true);
      case 'model_refusal_no_fallback': return this.#refusal(m, false);
      case 'plugin_install': return this.#pluginInstall(m);
      // Known and deliberately quiet: noise for a chat view, or already shown elsewhere (permission_denied is the tool
      // row's own error; memory_recall/tool_use_summary/worker_shutting_down/mirror_error/
      // elicitation_complete have no row yet; see Confluence "Harness support matrix").
      case 'hook_started': case 'hook_progress': case 'thinking_tokens': case 'notification': case 'session_state_changed':
      case 'permission_denied': case 'memory_recall': case 'worker_shutting_down': case 'mirror_error': case 'elicitation_complete':
        return [];
      default: return undefined;
    }
  }

  /**
   * IDX-1886: a heartbeat every 30 s of a tool that runs in front, and a helper's API retries. The real call is `parent_tool_use_id`
   * (the frame's own id is made up). A retry is said on the helper's task row; the next frame without one puts its line back.
   */
  #toolProgress(m: Obj): ActivityEvent[] {
    const out: ActivityEvent[] = [{ kind: 'alive' }];
    const parent = str(m.parent_tool_use_id) ?? str(m.tool_use_id);
    if (!parent) return out;
    const retry = isObj(m.subagent_retry) ? m.subagent_retry : undefined;
    if (retry) {
      const id = str(retry.agent_id);
      const task = id ? this.#tasks.get(id) : undefined;
      if (!task) return out;
      if (!this.#retrying.has(parent)) this.#retrying.set(parent, { taskId: task.taskId, summary: task.summary });
      out.push(this.#put({ ...task, summary: AGENT_ACTIVITY.retryLine(int(retry.attempt) ?? 1, int(retry.max_retries) ?? 1) }));
    } else if (m.heartbeat !== true) {
      const was = this.#retrying.get(parent);
      this.#retrying.delete(parent);
      const task = was ? this.#tasks.get(was.taskId) : undefined;
      if (was && task && task.status === 'running') out.push(this.#put({ ...task, summary: was.summary }));
    }
    return out;
  }

  /**
   * IDX-1886: `/clear` (or another reset) started a new conversation. A divider says so. The id to resume is the one on the
   * `system/init` that follows: `new_conversation_id` is not a session the CLI can open, so it only keys the row.
   */
  #cleared(m: Obj): ActivityEvent[] {
    return [{ kind: 'notice', id: `cleared:${this.#scope}:${str(m.new_conversation_id) ?? str(m.uuid) ?? this.#now()}`, part: {
      type: 'notice', kind: 'info', tone: 'info', title: CLEARED_ROW.title, detail: CLEARED_ROW.detail, cleared: true,
    } }];
  }

  /** IDX-1886: one row per chat and cause, however often the CLI says it while the disk stays full. */
  #writesLost(m: Obj): ActivityEvent[] {
    const code = str(m.error_code) ?? 'ENOSPC';
    const transcript = !Array.isArray(m.lost) || m.lost.includes('transcript');
    return [{ kind: 'notice', id: `writes-lost:${this.#scope}:${code}:${transcript ? 'transcript' : 'config'}`, part: {
      type: 'notice', kind: 'info', tone: 'error', title: WRITES_LOST.title(code, transcript), detail: WRITES_LOST.detail(transcript),
    } }];
  }

  /** Model output resumed: a retry or compaction line has run its course. */
  clearActivity(): ActivityEvent[] {
    if (this.#activity === 'none') return [];
    this.#activity = 'none';
    return [{ kind: 'activity', activity: { kind: 'none' } }];
  }

  /** The CLI process ended (stop, pause, crash): its tasks went with it. */
  endRunningTasks(reason: string): ActivityEvent[] {
    const out: ActivityEvent[] = [...this.clearActivity()];
    for (const t of this.#tasks.values()) {
      if (t.status !== 'running') continue;
      out.push(this.#put({ ...t, status: 'stopped', endedAt: this.#now(), error: reason }));
    }
    return out;
  }

  get runningTasks(): number { return [...this.#tasks.values()].filter((t) => t.status === 'running').length; }

  #put(part: TaskPartShape): ActivityEvent {
    this.#tasks.set(part.taskId, part);
    return { kind: 'task', part };
  }

  /** ticket 1921: what a task (a sub-agent's id is its task id) is doing, in the words of its row. */
  taskName(id: string): string | undefined {
    const t = this.#tasks.get(id);
    return (t?.purpose ?? t?.description) || undefined;
  }

  #task(m: Obj): TaskPartShape | undefined {
    const id = str(m.task_id);
    if (!id || this.#hidden.has(id)) return undefined;
    const known = this.#tasks.get(id);
    if (known) return known;
    // A task this process never announced (started before a restart, or a dropped bookend): adopt it.
    return {
      type: 'task', taskId: id, taskType: str(m.task_type) ?? (str(m.subagent_type) ? 'local_agent' : 'task'),
      description: str(m.description) ?? '', status: 'running', background: true, startedAt: this.#now(),
      ...(str(m.tool_use_id) ? { toolUseId: str(m.tool_use_id) } : {}),
      ...this.#purposeOf(m),
      ...(str(m.subagent_type) ? { subagentType: str(m.subagent_type) } : {}),
    };
  }

  /** IDX-237: the model called the Workflow tool: remember its declared name and phases for the task that follows. */
  workflowCall(toolUseId: string, toolName: string, input: unknown): void {
    if (toolName === 'Workflow') this.#wfCalls.set(toolUseId, workflowFromInput(input));
    // IDX-1404: the agent's own sentence for a call that may start a task (a background Bash, Monitor): the task row is named by it.
    const d = isObj(input) ? str(input.description) : undefined;
    if (d && d.trim() !== '' && toolName !== 'Agent' && toolName !== 'Task') {
      this.#purposes.set(toolUseId, d.trim());
      if (this.#purposes.size > PURPOSES_KEPT) this.#purposes.delete(this.#purposes.keys().next().value!);
    }
  }

  /** IDX-1404: the purpose of the call a task came from, when that call said one. */
  #purposeOf(m: Obj): { purpose: string } | Record<string, never> {
    const id = str(m.tool_use_id);
    const p = id ? this.#purposes.get(id) : undefined;
    return p ? { purpose: p } : {};
  }

  /** IDX-237: the Workflow tool answered (async launch): attach run id, transcripts folder and script path to its task row. */
  workflowResult(toolUseId: string, toolUseResult: unknown): ActivityEvent[] {
    const r = workflowFromResult(toolUseResult);
    if (!r) return [];
    const facts = mergeWorkflow(this.#wfCalls.get(toolUseId), r.facts);
    const known = this.#tasks.get(r.taskId);
    if (!known) { if (facts) this.#wfPending.set(r.taskId, facts); return []; }
    return [this.#put({ ...known, workflow: mergeWorkflow(known.workflow, facts) })];
  }

  #taskStarted(m: Obj): ActivityEvent[] {
    const id = str(m.task_id);
    if (!id) return [];
    if (m.skip_transcript === true || m.ambient === true) { this.#hidden.add(id); return []; }
    const subagentType = str(m.subagent_type);
    const part: TaskPartShape = {
      type: 'task', taskId: id, taskType: str(m.task_type) ?? (subagentType ? 'local_agent' : 'task'),
      description: str(m.description) ?? str(m.workflow_name) ?? '', status: 'running',
      background: m.is_backgrounded === true, startedAt: this.#now(),
      ...(str(m.tool_use_id) ? { toolUseId: str(m.tool_use_id) } : {}),
      ...this.#purposeOf(m),
      ...(subagentType ? { subagentType } : {}),
      ...(str(m.parent_task_id) ? { parentTaskId: str(m.parent_task_id) } : {}),
    };
    if (part.taskType === WORKFLOW_ROWS.taskType) {
      const call = str(m.tool_use_id) ? this.#wfCalls.get(str(m.tool_use_id)!) : undefined;
      const own: WorkflowFactsShape = { ...(str(m.workflow_name) ? { name: str(m.workflow_name) } : {}), ...(str(m.run_id) ? { runId: str(m.run_id) } : {}) };
      const workflow = mergeWorkflow(mergeWorkflow(call, this.#wfPending.get(id)), own);
      this.#wfPending.delete(id);
      if (workflow) part.workflow = workflow;
    }
    return [this.#put(part)];
  }

  #taskProgress(m: Obj): ActivityEvent[] {
    const t = this.#task(m);
    if (!t) return [];
    const usage = isObj(m.usage) ? m.usage : {};
    // A local_agent's progress `description` is its current step ("Running List all files…").
    const modelLine = str(m.summary);
    if (modelLine) this.#modelLine.add(t.taskId);
    const line = modelLine ?? (this.#modelLine.has(t.taskId) ? undefined : str(m.description) !== t.description ? str(m.description) : undefined);
    return [this.#put({
      ...t,
      ...(int(usage.total_tokens) !== undefined ? { tokens: int(usage.total_tokens) } : {}),
      ...(int(usage.tool_uses) !== undefined ? { toolUses: int(usage.tool_uses) } : {}),
      ...(int(usage.duration_ms) !== undefined ? { durationMs: int(usage.duration_ms) } : {}),
      ...(str(m.last_tool_name) ? { lastTool: str(m.last_tool_name) } : {}),
      ...(line ? { summary: clip(line, AGENT_ACTIVITY.taskSummaryMaxChars) } : {}),
    })];
  }

  #taskUpdated(m: Obj): ActivityEvent[] {
    const t = this.#task(m);
    const patch = isObj(m.patch) ? m.patch : {};
    if (!t) return [];
    const status = taskStatus(patch.status);
    const description = str(patch.description);
    return [this.#put({
      ...t,
      ...(status ? { status } : {}),
      ...(typeof patch.is_backgrounded === 'boolean' ? { background: patch.is_backgrounded } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(int(patch.end_time) !== undefined ? { endedAt: int(patch.end_time) } : {}),
      ...(str(patch.error) ? { error: str(patch.error) } : {}),
    })];
  }

  /** IDX-1886: what a background `Bash` or a `Monitor` call answered with, joined to the task row it started. */
  startFacts(toolName: string | undefined, data: unknown): ActivityEvent[] {
    if (!isObj(data) || (toolName !== 'Bash' && toolName !== 'Monitor')) return [];
    const id = str(toolName === 'Bash' ? data.backgroundTaskId : data.taskId);
    const known = id ? this.#tasks.get(id) : undefined;
    if (!known) return [];
    if (toolName === 'Monitor') return [this.#put({ ...known, monitor: true, ...(data.persistent === true ? { persistent: true } : {}) })];
    const outputFile = str(data.backgroundOutputPath);
    return outputFile ? [this.#put({ ...known, outputFile })] : [];
  }

  #taskNotification(m: Obj): ActivityEvent[] {
    const t = this.#task(m);
    if (!t || m.skip_transcript === true) return [];
    const status = taskStatus(m.status) ?? 'completed';
    const usage = isObj(m.usage) ? m.usage : {};
    const summary = str(m.summary);
    const part: TaskPartShape = {
      ...t, status, endedAt: t.endedAt ?? this.#now(),
      ...(summary ? { summary: clip(summary, AGENT_ACTIVITY.taskSummaryMaxChars) } : {}),
      ...(str(m.output_file) ? { outputFile: str(m.output_file) } : {}),
      ...(int(usage.total_tokens) !== undefined ? { tokens: int(usage.total_tokens) } : {}),
      ...(int(usage.tool_uses) !== undefined ? { toolUses: int(usage.tool_uses) } : {}),
      ...(int(usage.duration_ms) !== undefined ? { durationMs: int(usage.duration_ms) } : {}),
      ...(m.reason === 'worker_restart' ? { error: 'Claude Code restarted' } : {}),
    };
    const out: ActivityEvent[] = [this.#put(part)];
    // A foreground subagent finishing is shown by its card; a background task finishing gets a row, because Claude
    // may now continue on its own and the reply must not appear out of nowhere.
    if (part.background && m.ambient !== true) {
      const verb = status === 'completed' ? 'finished' : status === 'failed' ? 'failed' : 'stopped';
      out.push({ kind: 'notice', id: `task-done:${part.taskId}:${str(m.run_id) ?? ''}`, part: {
        type: 'notice', kind: 'task_done', taskId: part.taskId, title: `Background task ${verb}`,
        // IDX-926: the row carries the whole reply (up to BACKGROUND_REPLY.maxChars), not the 240-character card summary.
        ...(part.description || summary ? { detail: summary ? clip(summary, BACKGROUND_REPLY.maxChars) : part.description } : {}),
        tone: status === 'failed' ? 'error' : 'info',
        // IDX-1886: said by fields, so the chat does not have to read the CLI's sentence.
        ...(m.reason === 'worker_restart' || m.reason === 'unfinished_at_resume' ? { orphan: true } : {}),
        ...(part.taskType === 'local_agent' ? { agent: true } : {}),
      } });
    }
    return out;
  }

  /** Level signal (REPLACE semantics): adopt live tasks we never saw start. Ending is left to the edge events. */
  #backgroundLevel(m: Obj): ActivityEvent[] {
    const tasks = Array.isArray(m.tasks) ? m.tasks.filter(isObj) : [];
    const out: ActivityEvent[] = [];
    for (const raw of tasks) {
      const id = str(raw.task_id);
      if (!id || this.#hidden.has(id)) continue;
      if (raw.ambient === true) { this.#hidden.add(id); continue; }
      const known = this.#tasks.get(id);
      if (known && known.background && known.status === 'running') continue;
      if (known && known.status !== 'running') continue;
      const base = known ?? this.#task(raw);
      if (base) out.push(this.#put({ ...base, background: true }));
    }
    return out;
  }

  #compacted(m: Obj): ActivityEvent[] {
    const meta = isObj(m.compact_metadata) ? m.compact_metadata : {};
    const pre = int(meta.pre_tokens);
    const post = int(meta.post_tokens);
    const title = meta.trigger === 'auto' ? 'Conversation compacted automatically' : 'Conversation compacted';
    return [
      ...this.clearActivity(),
      { kind: 'notice', id: `compact:${str(m.uuid) ?? this.#now()}`, part: {
        type: 'notice', kind: 'compact', title,
        ...(pre !== undefined ? { preTokens: pre } : {}), ...(post !== undefined ? { postTokens: post } : {}),
      } },
      { kind: 'compacted' },
    ];
  }

  #status(m: Obj): ActivityEvent[] {
    const out: ActivityEvent[] = [];
    if (m.status === 'compacting') {
      if (this.#activity !== 'compacting') { this.#activity = 'compacting'; out.push({ kind: 'activity', activity: { kind: 'compacting' } }); }
      return out;
    }
    out.push(...this.clearActivity());
    if (m.compact_result === 'failed') {
      out.push({ kind: 'notice', id: `compact-failed:${str(m.uuid) ?? this.#now()}`, part: {
        type: 'notice', kind: 'compact', tone: 'error', title: COMPACT_ROW.failedTitle, ...(failedDetail(str(m.compact_error)) ? { detail: failedDetail(str(m.compact_error)) } : {}),
      } });
    }
    return out;
  }

  /**
   * SDK 0.3.29x `model_refusal_fallback` / `model_refusal_no_fallback`: the API refused the request. Before this the chat
   * showed nothing (the system message was dropped), so a refused turn looked like a silent stop.
   */
  #refusal(m: Obj, fellBack: boolean): ActivityEvent[] {
    const content = str(m.content);
    const explanation = str(m.api_refusal_explanation);
    const from = str(m.original_model);
    const to = str(m.fallback_model);
    const title = fellBack ? `Claude declined this request, retried with ${to ?? 'another model'}` : 'Claude declined this request';
    const detail = [content, explanation !== content ? explanation : undefined, from ? `Model: ${from}` : undefined].filter(Boolean).join('\n');
    return [{ kind: 'notice', id: `refusal:${str(m.uuid) ?? this.#now()}`, part: {
      type: 'notice', kind: 'info', tone: 'warning', title: clip(title, AGENT_ACTIVITY.taskSummaryMaxChars),
      ...(detail ? { detail: clip(detail, AGENT_ACTIVITY.noticeDetailMaxChars) } : {}),
    } }];
  }

  /** SDK `plugin_install`: only a failure is worth a row; started/installed/completed are routine. */
  #pluginInstall(m: Obj): ActivityEvent[] {
    if (m.status !== 'failed') return [];
    const name = str(m.name) ?? 'A plugin';
    return [{ kind: 'notice', id: `plugin:${str(m.uuid) ?? this.#now()}`, part: {
      type: 'notice', kind: 'info', tone: 'warning', title: `${name} could not be installed`,
      ...(str(m.error) ? { detail: clip(str(m.error) as string, AGENT_ACTIVITY.noticeDetailMaxChars) } : {}),
    } }];
  }

  #retry(m: Obj): ActivityEvent[] {
    this.#activity = 'retry';
    return [{ kind: 'activity', activity: {
      kind: 'retry', attempt: int(m.attempt) ?? 0, maxRetries: int(m.max_retries) ?? 0, delayMs: int(m.retry_delay_ms) ?? 0,
      ...(str(m.error) ? { error: str(m.error) } : typeof m.error_status === 'number' ? { error: `HTTP ${m.error_status}` } : {}),
    } }];
  }

  #rateLimit(m: Obj): ActivityEvent[] {
    const info = isObj(m.rate_limit_info) ? m.rate_limit_info : {};
    const status = str(info.status);
    if (!status) return [];
    const window = str(info.rateLimitType) ?? 'usage';
    // resetsAt is epoch seconds on the wire.
    const resetsAt = typeof info.resetsAt === 'number' && info.resetsAt > 0 ? Math.round(info.resetsAt * 1000) : undefined;
    // ticket 364: a rejection that extra usage covers (isUsingOverage / overage allowed) does not stop work: it reads as a warning.
    const covered = status === 'rejected' && (info.isUsingOverage === true || info.overageInUse === true || info.overageStatus === 'allowed' || info.overageStatus === 'allowed_warning');
    const key = `${status}${covered ? '+covered' : ''}:${resetsAt ?? ''}`;
    const prev = this.#limits.get(window);
    this.#limits.set(window, key);
    if (prev === key || (prev === undefined && status === 'allowed')) return [];
    const label = LIMIT_LABEL[window] ?? 'usage limit';
    // The row is written once per verdict change and then kept, so it never carries a percent: a figure frozen here went stale while the
    // account's live reading moved on (79% in the row next to 81% on the bar). The figure lives only in the account's usage.
    const title = covered ? `Over your ${label} · extra usage is covering it`
      : status === 'rejected' ? `Usage limit reached · ${label}`
      : status === 'allowed_warning' ? `Approaching your ${label}`
        : `Usage available again · ${label}`;
    return [{ kind: 'notice', id: `limit:${str(m.uuid) ?? this.#now()}`, part: {
      type: 'notice', kind: 'limit', title, limitStatus: covered ? 'allowed_warning' : status,
      tone: covered ? 'warning' : status === 'rejected' ? 'error' : status === 'allowed_warning' ? 'warning' : 'info',
      ...(resetsAt !== undefined ? { resetsAt } : {}),
    } }];
  }
}
