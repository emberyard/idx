import type {
  SDKAssistantMessage, SDKCommandsChangedMessage, SDKMessage, SDKPartialAssistantMessage, SDKResultMessage,
  SDKSystemMessage, SDKUserMessage, SDKUserMessageReplay, SlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { DriverMessage, InitInfo, Part } from '@idx/protocol/driver';
import { CHECKLIST, KEPT_RESULT, SCHEDULED_WORK } from '@idx/protocol/config';
import { LIMIT_REPLY } from '@idx/protocol/config-limit-continue';
import { ActivityMapper, type ActivityEvent } from './activity.js';

export type MapperEvent =
  | { kind: 'message'; message: DriverMessage }
  | { kind: 'delta'; messageId: string; part: 'text' | 'thinking'; text: string }
  /** `sub`: inside a subagent (not the turn's own tool count); `parent` = the Agent call it runs under (IDX-1495: decides whose files it wrote). */
  | { kind: 'toolUse'; id: string; name: string; input: unknown; sub?: true; parent?: string }
  | { kind: 'toolResult'; id: string; isError: boolean; toolUseResult: unknown; sub?: true }
  /** ticket 271: the pictures of a tool result just emitted as `message`; the driver saves them and re-emits the message with their paths. */
  | { kind: 'toolImages'; message: DriverMessage; images: Array<{ mediaType: string; data: string }> }
  | { kind: 'assistantText'; text: string }
  | { kind: 'assistantError'; code: string }
  | { kind: 'replay'; uuid: string; text: string }
  | { kind: 'init'; info: InitInfo }
  | { kind: 'commands'; commands: SlashCommand[] }
  /** IDX-401: the CLI's predicted next user message (arrives after the turn's `result`). */
  | { kind: 'suggestion'; text: string }
  | { kind: 'result'; result: SDKResultMessage }
  /** Main-thread model output arrived (a turn is under way, even one Claude started on its own). */
  | { kind: 'output' }
  | ActivityEvent;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;
export const isInit = (m: SDKMessage): m is SDKSystemMessage => m.type === 'system' && (m as { subtype?: unknown }).subtype === 'init';
export const isCommandsChanged = (m: SDKMessage): m is SDKCommandsChangedMessage =>
  m.type === 'system' && (m as { subtype?: unknown }).subtype === 'commands_changed';
export const isReplay = (m: SDKMessage): m is SDKUserMessageReplay => m.type === 'user' && (m as { isReplay?: unknown }).isReplay === true;

export function blockToPart(block: unknown): Part | undefined {
  if (!isObj(block)) return undefined;
  switch (block.type) {
    case 'text': return typeof block.text === 'string' ? { type: 'text', text: block.text } : undefined;
    case 'thinking': return typeof block.thinking === 'string' ? { type: 'thinking', text: block.thinking } : undefined;
    case 'tool_use':
      return typeof block.id === 'string' && typeof block.name === 'string'
        ? { type: 'tool_use', id: block.id, name: block.name, input: block.input }
        : undefined;
    default: return undefined;
  }
}

export function stringifyToolOutput(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (isObj(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : isObj(b) && b.type === 'image' ? '[image]' : ''))
    .filter((s) => s.length > 0)
    .join('\n');
}

/**
 * The structured results kept on a `tool_result` part, by tool name (sdk-tools.d.ts): only the listed fields, and only when small.
 * To keep another tool's result, add a row. ticket 243: a task result (`{ task }` / `{ tasks }`) is kept whole, whatever the tool is named,
 * so the checklist never has to parse prose.
 */
export const KEPT_RESULTS: Readonly<Record<string, readonly string[]>> = {
  [SCHEDULED_WORK.tools.create]: ['id', 'humanSchedule', 'recurring', 'nextFireAt', 'maxAgeMs'],
  [SCHEDULED_WORK.tools.remove]: ['id', 'endedLoopWakeup'],
  [SCHEDULED_WORK.tools.list]: ['jobs'],
  [SCHEDULED_WORK.tools.wakeup]: ['scheduledFor', 'clampedDelaySeconds', 'stopped'],
  // IDX-1886. Never a command, its output or file contents: they can hold secrets and are already in the row's text.
  Bash: ['backgroundTaskId', 'backgroundOutputPath', 'timedOutAfterMs', 'backgroundedByUser'],
  Monitor: ['taskId', 'timeoutMs', 'persistent'],
  TaskStop: ['task_id', 'task_type'],
  AskUserQuestion: ['answers', 'response'],
  ReportFindings: ['count', 'level', 'findings'],
  ProposeGoal: ['condition', 'askUser'],
  WebSearch: ['results'],
};
/** Fields kept of each row of a kept list: never a job's prompt or a finding's long scenario. */
const KEPT_ROW_FIELDS: Readonly<Record<string, readonly string[]>> = {
  jobs: ['id', 'cron', 'humanSchedule', 'recurring', 'nextFireAt'],
  findings: ['file', 'line', 'short_summary', 'summary', 'severity', 'verdict', 'outcome'],
};
const pick = (from: Obj, fields: readonly string[]): Obj => Object.fromEntries(fields.flatMap((f) => (from[f] === undefined ? [] : [[f, from[f]]])));
const clip = (row: Obj): Obj => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, KEPT_RESULT.textChars) : v]));

/** A search's pages, as title + address, out of the `results` blocks (the model's own prose between them is left out). */
function searchLinksOf(results: unknown): Array<{ title: string; url: string }> {
  if (!Array.isArray(results)) return [];
  return results.flatMap((r) => (isObj(r) && Array.isArray(r.content) ? r.content : []))
    .flatMap((l) => (isObj(l) && typeof l.title === 'string' && typeof l.url === 'string' ? [{ title: l.title.slice(0, KEPT_RESULT.textChars), url: l.url }] : []))
    .slice(0, KEPT_RESULT.rows);
}

function shaped(name: string, fields: readonly string[], result: Obj): Obj | undefined {
  if (name === 'WebSearch') {
    const links = searchLinksOf(result.results);
    return links.length > 0 ? { links } : undefined;
  }
  // A command that ran in front has nothing here the app reads.
  if (name === 'Bash' && result.backgroundTaskId === undefined && result.timedOutAfterMs === undefined) return undefined;
  const kept = pick(result, fields);
  for (const [key, rowFields] of Object.entries(KEPT_ROW_FIELDS)) {
    const rows = kept[key];
    if (Array.isArray(rows)) kept[key] = rows.slice(0, key === 'findings' ? KEPT_RESULT.rows : rows.length).map((r: unknown) => (isObj(r) ? clip(pick(r, rowFields)) : r));
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export function keptResult(name: string | undefined, toolUseResult: unknown): unknown {
  if (!isObj(toolUseResult)) return undefined;
  const fields = name !== undefined && Object.hasOwn(KEPT_RESULTS, name) ? KEPT_RESULTS[name] : undefined;
  if (!fields && !('task' in toolUseResult || 'tasks' in toolUseResult)) return undefined;
  const kept = fields ? shaped(name!, fields, toolUseResult) : toolUseResult;
  if (kept === undefined) return undefined;
  try {
    return JSON.stringify(kept).length <= CHECKLIST.dataMaxChars ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** IDX-1886: see `LIMIT_REPLY`. Neither a model name nor a code (an older CLI) leaves it to the sentence rules. */
function limitRuledOut(msg: SDKAssistantMessage): boolean {
  if (msg.error !== undefined) return !LIMIT_REPLY.errorCodes.includes(msg.error);
  const model: unknown = msg.message.model;
  return typeof model === 'string' && model !== '' && model !== LIMIT_REPLY.cliModel;
}

/** ticket 271: the base64 images inside a tool result's content, in order. */
export function resultImages(content: unknown): Array<{ mediaType: string; data: string }> {
  if (!Array.isArray(content)) return [];
  return content.flatMap((b) => {
    if (!isObj(b) || b.type !== 'image' || !isObj(b.source) || b.source.type !== 'base64') return [];
    const { media_type: mediaType, data } = b.source;
    return typeof mediaType === 'string' && typeof data === 'string' && data.length > 0 ? [{ mediaType, data }] : [];
  });
}

export function toolResultBlocks(content: unknown): Array<{ id: string; output: string; isError: boolean; images: Array<{ mediaType: string; data: string }> }> {
  if (!Array.isArray(content)) return [];
  const out: Array<{ id: string; output: string; isError: boolean; images: Array<{ mediaType: string; data: string }> }> = [];
  for (const b of content) {
    if (isObj(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
      out.push({ id: b.tool_use_id, output: stringifyToolOutput(b.content), isError: b.is_error === true, images: resultImages(b.content) });
    }
  }
  return out;
}

export function userText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b): b is Obj => isObj(b) && b.type === 'text' && typeof b.text === 'string').map((b) => String(b.text)).join('\n');
}

/**
 * Pure SDKMessage -> MapperEvent translation. Assistant messages arrive one content block at a time and
 * share `message.id`; they are upserted with `partial: true` while they may still grow, and re-emitted
 * once with `partial: false` when the next top-level message (or the turn result) closes them.
 */
export class TranscriptMapper {
  readonly #sessionId: string;
  readonly #now: () => number;
  /** True while the main thread's last message may still grow (`partial`). */
  #open = false;
  /**
   * ticket 1915: the last assistant message of each thread ('' = the main one, else the Agent call). It survives `flush()`: the CLI can send
   * more blocks of the same `message.id` after a tool result, and the host replaces a message's parts, so every upsert carries all of them.
   */
  readonly #last = new Map<string, DriverMessage>();
  #streamMessageId: string | undefined;
  readonly #activity: ActivityMapper;
  /** Tool calls still waiting for a result that `KEPT_RESULTS` reads by name. */
  readonly #keptNames = new Map<string, string>();

  constructor(sessionId: string, now: () => number) {
    this.#sessionId = sessionId;
    this.#now = now;
    this.#activity = new ActivityMapper(now, sessionId);
  }

  /** The CLI process ended: running tasks are marked stopped, transient activity cleared. */
  endRunningTasks(reason: string): MapperEvent[] { return this.#activity.endRunningTasks(reason); }
  taskName(id: string): string | undefined { return this.#activity.taskName(id); }

  handle(msg: SDKMessage): MapperEvent[] {
    if (isInit(msg)) {
      return [{ kind: 'init', info: {
        providerSessionId: msg.session_id, model: msg.model, permissionMode: msg.permissionMode,
        claudeCodeVersion: msg.claude_code_version, slashCommands: msg.slash_commands,
        terminalSlashCommands: msg.terminal_slash_commands ?? [], capabilities: msg.capabilities ?? [],
        ...(typeof msg.output_style === 'string' ? { outputStyle: msg.output_style } : {}),
        ...(msg.fast_mode_state ? { fastModeState: msg.fast_mode_state } : {}),
        ...(msg.fast_mode_disabled_reason ? { fastModeDisabledReason: msg.fast_mode_disabled_reason } : {}),
      } }];
    }
    if (isCommandsChanged(msg)) return [{ kind: 'commands', commands: msg.commands }];
    const activity = this.#activity.handle(msg);
    if (activity !== undefined) return activity;
    if (isReplay(msg)) return this.#replay(msg);
    switch (msg.type) {
      case 'assistant': return this.#assistantMessage(msg);
      case 'user': return this.#toolResults(msg);
      case 'stream_event': return this.#stream(msg);
      case 'result': {
        const closed = this.flush();
        this.#streamMessageId = undefined;
        return [...closed, ...this.#activity.clearActivity(), { kind: 'result', result: msg }];
      }
      // IDX-1886: a failed sign-in refresh is the same thing as a refused reply: the sign-in notice. Its `output` lines are never kept.
      case 'auth_status': return msg.error !== undefined && !msg.isAuthenticating ? [{ kind: 'assistantError', code: 'authentication_failed' }] : [];
      case 'prompt_suggestion': return typeof msg.suggestion === 'string' && msg.suggestion.trim() !== '' ? [{ kind: 'suggestion', text: msg.suggestion.trim() }] : [];
      default: return [];
    }
  }

  /** Close the growing assistant message, if any (emits its final, non-partial upsert). */
  flush(): MapperEvent[] {
    const last = this.#last.get('');
    if (!this.#open || last === undefined) return [];
    this.#open = false;
    return [{ kind: 'message', message: { ...last, partial: false } }];
  }

  #assistantMessage(msg: SDKAssistantMessage): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return this.#subAssistant(msg, msg.parent_tool_use_id);
    const id = msg.message.id;
    const events: MapperEvent[] = this.#last.get('')?.id !== id ? this.flush() : [];
    // Trailing, so the transcript events keep their order: model output is under way (and any retry line is over).
    const extra: MapperEvent[] = [{ kind: 'output' }, ...this.#activity.clearActivity()];
    if (msg.error !== undefined) extra.push({ kind: 'assistantError', code: msg.error });
    const content: unknown[] = Array.isArray(msg.message.content) ? msg.message.content : [];
    const added: Part[] = [];
    for (const block of content) {
      const part = blockToPart(block);
      if (part === undefined) continue;
      added.push(part);
      if (part.type === 'tool_use') this.#noteKept(part.id, part.name);
      if (part.type === 'tool_use') { extra.push({ kind: 'toolUse', id: part.id, name: part.name, input: part.input }); this.#activity.workflowCall(part.id, part.name, part.input); }
      if (part.type === 'text') extra.push({ kind: 'assistantText', text: part.text });
    }
    if (added.length === 0) return [...events, ...extra];
    const next = this.#append('', id, added, { partial: true, ...(limitRuledOut(msg) ? { limitRuledOut: true } : {}) });
    this.#open = true;
    return [...events, { kind: 'message', message: next }, ...extra];
  }

  #replay(msg: SDKUserMessageReplay): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return [];
    if (toolResultBlocks(msg.message.content).length > 0) return [];
    return [...this.flush(), { kind: 'replay', uuid: msg.uuid, text: userText(msg.message.content) }];
  }

  /**
   * IDX-62: a subagent's own step. Kept as its own message tagged with the Agent call it runs under, written as
   * each block lands (not partial: a subagent's text is never streamed). Empty thinking (signature only) is dropped.
   */
  #subAssistant(msg: SDKAssistantMessage, parent: string): MapperEvent[] {
    const id = msg.message.id;
    const content: unknown[] = Array.isArray(msg.message.content) ? msg.message.content : [];
    const added: Part[] = [];
    const extra: MapperEvent[] = [];
    for (const block of content) {
      const part = blockToPart(block);
      if (part === undefined || (part.type === 'thinking' && part.text.trim() === '')) continue;
      added.push(part);
      if (part.type === 'tool_use') { this.#noteKept(part.id, part.name); extra.push({ kind: 'toolUse', id: part.id, name: part.name, input: part.input, sub: true, parent }); }
    }
    if (added.length === 0) return extra;
    const next = this.#append(parent, id, added, { parentToolUseId: parent });
    return [{ kind: 'message', message: next }, ...extra];
  }

  /** `added` joins the thread's last message when it has the same id, else starts its next one. */
  #append(thread: string, id: string, added: readonly Part[], more: Partial<DriverMessage>): DriverMessage {
    const last = this.#last.get(thread);
    const prev: DriverMessage = last?.id === id ? last : { id, sessionId: this.#sessionId, role: 'assistant', parts: [], ts: this.#now() };
    const next: DriverMessage = { ...prev, ...more, parts: [...prev.parts, ...added] };
    this.#last.set(thread, next);
    return next;
  }

  #noteKept(id: string, name: string): void {
    if (Object.hasOwn(KEPT_RESULTS, name)) this.#keptNames.set(id, name);
  }

  #toolResults(msg: SDKUserMessage): MapperEvent[] {
    const parent = msg.parent_tool_use_id;
    const blocks = toolResultBlocks(msg.message.content);
    // A subagent's first user message is its prompt (already on the Agent call): not a step.
    if (blocks.length === 0) return [];
    const events: MapperEvent[] = parent === null ? this.flush() : [];
    for (const b of blocks) {
      const name = this.#keptNames.get(b.id);
      const data = blocks.length === 1 && !b.isError ? keptResult(name, msg.tool_use_result) : undefined;
      this.#keptNames.delete(b.id);
      const message: DriverMessage = {
        id: `tool:${b.id}`, sessionId: this.#sessionId, role: 'tool', ts: this.#now(),
        parts: [{ type: 'tool_result', id: b.id, output: b.output, isError: b.isError, ...(data === undefined ? {} : { data }) }],
        ...(parent === null ? {} : { parentToolUseId: parent }),
      };
      events.push({ kind: 'message', message });
      // IDX-1886: a background command's output file and a Monitor's kind come from the result's fields, not its sentence.
      if (data !== undefined) events.push(...this.#activity.startFacts(name, data));
      if (b.images.length > 0) events.push({ kind: 'toolImages', message, images: b.images });
      events.push({
        kind: 'toolResult', id: b.id, isError: b.isError, toolUseResult: blocks.length === 1 ? msg.tool_use_result : undefined,
        ...(parent === null ? {} : { sub: true as const }),
      });
      // IDX-237: a Workflow launch answered: its run id, transcripts folder and script path join the task row.
      if (parent === null && blocks.length === 1 && !b.isError) events.push(...this.#activity.workflowResult(b.id, msg.tool_use_result));
    }
    return events;
  }

  #stream(msg: SDKPartialAssistantMessage): MapperEvent[] {
    if (msg.parent_tool_use_id !== null) return [];
    const ev: unknown = msg.event;
    if (!isObj(ev)) return [];
    if (ev.type === 'message_start') {
      const message = ev.message;
      if (isObj(message) && typeof message.id === 'string') this.#streamMessageId = message.id;
      return [{ kind: 'output' }, ...this.#activity.clearActivity()];
    }
    const delta = ev.delta;
    const messageId = this.#streamMessageId;
    if (ev.type !== 'content_block_delta' || !isObj(delta) || messageId === undefined) return [];
    if (delta.type === 'text_delta' && typeof delta.text === 'string') return [{ kind: 'delta', messageId, part: 'text', text: delta.text }];
    if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') return [{ kind: 'delta', messageId, part: 'thinking', text: delta.thinking }];
    return [];
  }
}
