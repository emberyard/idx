import { SIGN_IN_SWITCH } from '@idx/protocol/config-start-failure';
import type { SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DriverMessage, FileChange, Part, StatusEvent } from '@idx/protocol/driver';
import { CLAUDE_REPORTED } from '@idx/protocol/config';
import type { LiveUsage } from '@idx/protocol/schemas';
import { aggregate, changeFor, isFileTool } from './files-changed.js';
import type { MapperEvent } from './mapper.js';

/**
 * How a finished turn ends. IDX-101 (same rule as Gemini, IDX-93): a reply that ends with "?" is a finished turn
 * (done), never "waiting on you". Waiting means a real prompt only: a permission, an AskUserQuestion or a plan
 * approval, which arrive as permission requests (driver `onRequest`), never from the reply's wording.
 */
export function classify(
  result: SDKResultMessage,
  s: { interrupted: boolean; assistantError: string | undefined },
): StatusEvent {
  if (s.interrupted) return { status: 'idle' };
  // IDX-947: an expired sign-in has a clear next step; it wins over whatever else the failed turn said.
  if (s.assistantError === 'authentication_failed') return { status: 'error', attention: 'error', detail: CLAUDE_REPORTED.signInExpired };
  if (result.subtype !== 'success') return { status: 'error', attention: 'error', detail: result.errors.join('\n') || result.subtype };
  // ticket 1865: the refusal's own words are what the chat needs to offer its one exit, never the error code beside them.
  // Only on a failed turn, or when the refusal is the whole reply: an answer that merely mentions these words is an ordinary answer.
  const failed = result.is_error || s.assistantError !== undefined;
  // An interrupted turn (Send now) can end with no text at all, whatever the type says.
  const said = typeof result.result === 'string' ? result.result.trim() : '';
  if (failed ? SIGN_IN_SWITCH.refused.test(said) : SIGN_IN_SWITCH.row.test(said)) return { status: 'error', attention: 'error', detail: result.result };
  if (failed) {
    // ticket 1899: the CLI's own words ("API Error: 529 Overloaded…") say what went wrong and whether it passes; the bare code ("server_error") says neither.
    return { status: 'error', attention: 'error', detail: result.is_error && said !== '' ? said : s.assistantError ?? result.result };
  }
  return { status: 'done', attention: 'done' };
}

/** IDX-1495: how many background Agent call ids the tracker remembers (oldest dropped first). */
const BACKGROUND_KEPT = 500;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** IDX-626: the lifetime of the cache entry a result wrote, from `usage.cache_creation` (`ephemeral_5m_input_tokens` / `ephemeral_1h_input_tokens`). Both written = the shorter; neither (or no split) = undefined. */
export function cacheTtlOf(split: unknown): '5m' | '1h' | undefined {
  if (!split || typeof split !== 'object') return undefined;
  const c = split as Record<string, unknown>;
  const m5 = typeof c['ephemeral_5m_input_tokens'] === 'number' ? c['ephemeral_5m_input_tokens'] : 0;
  const h1 = typeof c['ephemeral_1h_input_tokens'] === 'number' ? c['ephemeral_1h_input_tokens'] : 0;
  return m5 > 0 ? '5m' : h1 > 0 ? '1h' : undefined;
}

export class TurnTracker {
  #uses = new Map<string, { name: string; input: unknown; parent?: string }>();
  /**
   * IDX-1495: Agent calls that run in the background (`run_in_background`, or a task the CLI reports as backgrounded).
   * Their edits belong to that worker, not to whichever lead turn is open when they land (a worker in its own worktree
   * showed as "Outside the project" files with Discard on the lead's reply). Kept across turns: a worker outlives the turn.
   */
  #background = new Set<string>();
  #changes: FileChange[] = [];
  #toolCount = 0;
  #assistantError: string | undefined;
  /**
   * The CLI's running cost estimate at the previous result. Its total is cumulative per query() call AND, since Claude Code 2.1.277,
   * a resumed or forked call starts from the session's earlier spend (IDX-1519), so a fresh tracker for a resumed chat must be seeded
   * with the total the chat had already reached (`seedTotalCost`), else the first reply of every resume books the whole history.
   */
  #lastTotalCost = 0;

  /** IDX-1519: the session's running total before this process started (0 for a new chat or when none was stored). */
  seedTotalCost(usd: number | undefined): void {
    this.#lastTotalCost = typeof usd === 'number' && Number.isFinite(usd) && usd > 0 ? usd : 0;
  }
  /** IDX-155: the model of the turn's last main-thread assistant message. */
  #model: string | undefined;
  /** IDX-505: the prompt size of the turn's last main-thread model call (input + cache reads + cache writes). */
  #lastInput: number | undefined;

  /** IDX-505: a main-thread assistant message's own `usage`: the newest one is the last call's prompt. */
  noteCall(usage: unknown): void {
    const u = usage as Partial<Record<string, unknown>> | undefined;
    if (!u || typeof u !== 'object') return;
    const total = n(u['input_tokens']) + n(u['cache_read_input_tokens']) + n(u['cache_creation_input_tokens']);
    if (total > 0) this.#lastInput = total;
  }

  /** IDX-404: output tokens of the turn's finished model calls, the open call's own running figure, and the newest call's prompt size. */
  #liveDone = 0;
  #liveOpen = 0;
  #liveIn: number | undefined;

  /**
   * IDX-404: the API's own stream usage for a MAIN-thread model call: `message_start.message.usage` carries the prompt, `message_delta.usage.output_tokens`
   * the output so far of that call (cumulative, so it replaces, never adds). Returns the turn's running figures when they changed, else undefined.
   * Nothing is estimated: a key the stream did not carry stays absent. Cost is never streamed, so there is none here.
   */
  noteStream(ev: unknown): LiveUsage | undefined {
    const e = ev as { type?: unknown; message?: { usage?: unknown }; usage?: unknown } | null;
    if (!e || typeof e !== 'object') return undefined;
    if (e.type === 'message_start') {
      this.#liveDone += this.#liveOpen;
      this.#liveOpen = 0;
      const u = e.message?.usage as Partial<Record<string, unknown>> | undefined;
      const total = u && typeof u === 'object' ? n(u['input_tokens']) + n(u['cache_read_input_tokens']) + n(u['cache_creation_input_tokens']) : 0;
      if (total === 0) return undefined;
      this.#liveIn = total;
      return this.#liveSnapshot();
    }
    if (e.type === 'message_delta') {
      const out = (e.usage as { output_tokens?: unknown } | undefined)?.output_tokens;
      if (typeof out !== 'number' || !Number.isFinite(out) || out < 0) return undefined;
      this.#liveOpen = Math.floor(out);
      return this.#liveSnapshot();
    }
    return undefined;
  }

  #liveSnapshot(): LiveUsage {
    const out = this.#liveDone + this.#liveOpen;
    return { ...(this.#liveIn === undefined ? {} : { inputTokens: this.#liveIn }), ...(out > 0 ? { outputTokens: out } : {}) };
  }

  /** IDX-155: a main-thread assistant message's `message.model` (synthetic error replies are not a model). */
  noteModel(model: unknown): void {
    if (typeof model === 'string' && model !== '' && !model.startsWith('<')) this.#model = model;
  }

  /** IDX-155: the turn's model: the one that answered, else the result's busiest model (most output tokens). */
  #turnModel(result: SDKResultMessage): string | undefined {
    if (this.#model !== undefined) return this.#model;
    let best: string | undefined;
    let most = -1;
    for (const [id, m] of Object.entries(result.modelUsage ?? {})) {
      if (n(m.outputTokens) > most) { most = n(m.outputTokens); best = id; }
    }
    return best;
  }

  observe(ev: MapperEvent): void {
    switch (ev.kind) {
      case 'toolUse':
        this.#uses.set(ev.id, { name: ev.name, input: ev.input, ...(ev.sub === true && ev.parent ? { parent: ev.parent } : {}) });
        if (isObj(ev.input) && ev.input['run_in_background'] === true) this.#markBackground(ev.id);
        // A foreground subagent's edits count as files changed by the turn; its tool calls are the subagent card's, not ours.
        if (ev.sub === true) break;
        this.#toolCount += 1;
        break;
      case 'task':
        if (ev.part.background === true && ev.part.toolUseId) this.#markBackground(ev.part.toolUseId);
        break;
      case 'toolResult': {
        const use = this.#uses.get(ev.id);
        if (!use || ev.isError || !isFileTool(use.name)) break;
        if (ev.sub === true && !this.#ownedByTurn(ev.id)) break;
        const change = changeFor(use.name, use.input, ev.toolUseResult);
        if (change) this.#changes.push(change);
        break;
      }
      case 'assistantError':
        this.#assistantError = ev.code;
        break;
      default:
        break;
    }
  }

  #markBackground(id: string): void {
    this.#background.add(id);
    if (this.#background.size > BACKGROUND_KEPT) this.#background.delete(this.#background.values().next().value!);
  }

  /**
   * IDX-1495: a subagent's edit is the turn's only when its chain of Agent calls starts at a call made in THIS turn and no
   * call on the way runs in the background. A parent this turn never saw (a worker started in an earlier turn) is not ours.
   */
  #ownedByTurn(id: string): boolean {
    let at = this.#uses.get(id)?.parent;
    for (let hops = 0; at !== undefined && hops < 16; hops += 1) {
      if (this.#background.has(at)) return false;
      const use = this.#uses.get(at);
      if (!use) return false;
      if (use.parent === undefined) return true;
      at = use.parent;
    }
    return false;
  }

  /** A usage part when the result carries usage numbers (crash/startup-error results may not). */
  #usage(result: SDKResultMessage, durationMs: number): Part | undefined {
    const u = result.usage as Partial<Record<string, unknown>> | undefined;
    if (!u || typeof u['output_tokens'] !== 'number') return undefined;
    const total = n(result.total_cost_usd);
    // A total that went DOWN means the running total started over (a /clear, or a CLI older than 2.1.277 that does not restore it on
    // resume): what it shows now is the spend since that start, so it is the reply's cost, not 0.
    const costUsd = total <= 0 ? 0 : Math.round((total >= this.#lastTotalCost ? total - this.#lastTotalCost : total) * 1e6) / 1e6;
    // A crash result may carry every cost field zeroed (SDK docs): that says nothing about the running total, so keep the old baseline.
    if (total > 0) this.#lastTotalCost = total;
    const models = Object.values(result.modelUsage ?? {});
    const modelIn = models.reduce((s, m) => s + n(m.inputTokens) + n(m.cacheReadInputTokens) + n(m.cacheCreationInputTokens), 0);
    const modelOut = models.reduce((s, m) => s + n(m.outputTokens), 0);
    const model = this.#turnModel(result);
    return {
      type: 'usage',
      inputTokens: n(u['input_tokens']) + n(u['cache_read_input_tokens']) + n(u['cache_creation_input_tokens']),
      outputTokens: n(u['output_tokens']),
      // IDX-496: the cache parts, reported apart so a cost can be re-priced later (absent = the result did not carry the key).
      ...(typeof u['cache_read_input_tokens'] === 'number' ? { cacheReadTokens: n(u['cache_read_input_tokens']) } : {}),
      ...(typeof u['cache_creation_input_tokens'] === 'number' ? { cacheWriteTokens: n(u['cache_creation_input_tokens']) } : {}),
      ...(cacheTtlOf(u['cache_creation']) ? { cacheTtl: cacheTtlOf(u['cache_creation'])! } : {}),
      ...(u['speed'] === 'fast' ? { fastMode: true } : {}),
      ...(typeof (u['output_tokens_details'] as { thinking_tokens?: unknown } | undefined)?.thinking_tokens === 'number' ? { reasoningTokens: n((u['output_tokens_details'] as { thinking_tokens?: unknown }).thinking_tokens) } : {}),
      durationMs: Math.max(0, Math.round(durationMs)),
      costUsd,
      totalCostUsd: total,
      totalTokens: modelIn + modelOut,
      ...(typeof result.num_turns === 'number' && result.num_turns > 1 ? { calls: Math.floor(result.num_turns) } : {}),
      ...(this.#lastInput !== undefined ? { lastInputTokens: this.#lastInput } : {}),
      // IDX-662: the CLI's own turn time, to check IDX's clock against (never shown as the measured figure).
      ...(typeof result.duration_ms === 'number' && Number.isFinite(result.duration_ms) && result.duration_ms >= 0 ? { cliDurationMs: Math.round(result.duration_ms) } : {}),
      ...(model === undefined ? {} : { model }),
    };
  }

  finish(
    result: SDKResultMessage,
    ctx: { interrupted: boolean; durationMs: number; summaryId: string; sessionId: string; now: number },
  ): { summary: DriverMessage | undefined; outcome: StatusEvent } {
    const parts: Part[] = [];
    if (this.#toolCount > 0) parts.push({ type: 'worked', durationMs: ctx.durationMs, toolCount: this.#toolCount });
    const files = aggregate(this.#changes);
    if (files.length > 0) parts.push({ type: 'files_changed', files });
    const usage = this.#usage(result, ctx.durationMs);
    if (usage) parts.push(usage);
    const outcome = classify(result, { interrupted: ctx.interrupted, assistantError: this.#assistantError });
    this.#uses = new Map();
    this.#changes = [];
    this.#toolCount = 0;
    this.#assistantError = undefined;
    this.#model = undefined;
    this.#lastInput = undefined;
    this.#liveDone = 0;
    this.#liveOpen = 0;
    this.#liveIn = undefined;
    const summary: DriverMessage | undefined = parts.length > 0
      ? { id: ctx.summaryId, sessionId: ctx.sessionId, role: 'system', parts, ts: ctx.now }
      : undefined;
    return { summary, outcome };
  }
}

/**
 * ticket 1547: the turn's wall time. From the start IDX saw; when none was seen (a result with no send or first output before it), the CLI's
 * own figure; else 0. Never `now - 0`: that is the whole Unix time.
 */
export function turnDurationMs(startedAt: number | undefined, now: number, cliDurationMs: unknown): number {
  if (startedAt !== undefined && Number.isFinite(startedAt)) return Math.max(0, now - startedAt);
  return typeof cliDurationMs === 'number' && Number.isFinite(cliDurationMs) && cliDurationMs >= 0 ? Math.round(cliDurationMs) : 0;
}
