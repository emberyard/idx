import type { SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DriverMessage, FileChange, Part, StatusEvent } from '@idx/protocol/driver';
import { aggregate, changeFor, isFileTool } from './files-changed.js';
import type { MapperEvent } from './mapper.js';

export function endsWithQuestion(text: string): boolean {
  return text.trim().replace(/[\s*_`)\]"'\u201d\u2019]+$/u, '').endsWith('?');
}

export function classify(
  result: SDKResultMessage,
  s: { interrupted: boolean; lastText: string; assistantError: string | undefined },
): StatusEvent {
  if (s.interrupted) return { status: 'idle' };
  if (result.subtype !== 'success') return { status: 'error', attention: 'error', detail: result.errors.join('\n') || result.subtype };
  if (result.is_error || s.assistantError !== undefined) {
    return { status: 'error', attention: 'error', detail: s.assistantError ?? result.result };
  }
  if (endsWithQuestion(s.lastText)) return { status: 'needs_you', attention: 'question' };
  return { status: 'done', attention: 'done' };
}

export class TurnTracker {
  #uses = new Map<string, { name: string; input: unknown }>();
  #changes: FileChange[] = [];
  #toolCount = 0;
  #lastText = '';
  #assistantError: string | undefined;

  observe(ev: MapperEvent): void {
    switch (ev.kind) {
      case 'toolUse':
        this.#toolCount += 1;
        this.#uses.set(ev.id, { name: ev.name, input: ev.input });
        this.#lastText = '';
        break;
      case 'toolResult': {
        const use = this.#uses.get(ev.id);
        if (!use || ev.isError || !isFileTool(use.name)) break;
        const change = changeFor(use.name, use.input, ev.toolUseResult);
        if (change) this.#changes.push(change);
        break;
      }
      case 'assistantText':
        this.#lastText = ev.text;
        break;
      case 'assistantError':
        this.#assistantError = ev.code;
        break;
      default:
        break;
    }
  }

  finish(
    result: SDKResultMessage,
    ctx: { interrupted: boolean; durationMs: number; summaryId: string; sessionId: string; now: number },
  ): { summary: DriverMessage | undefined; outcome: StatusEvent } {
    const parts: Part[] = [];
    if (this.#toolCount > 0) parts.push({ type: 'worked', durationMs: ctx.durationMs, toolCount: this.#toolCount });
    const files = aggregate(this.#changes);
    if (files.length > 0) parts.push({ type: 'files_changed', files });
    const outcome = classify(result, { interrupted: ctx.interrupted, lastText: this.#lastText, assistantError: this.#assistantError });
    this.#uses = new Map();
    this.#changes = [];
    this.#toolCount = 0;
    this.#lastText = '';
    this.#assistantError = undefined;
    const summary: DriverMessage | undefined = parts.length > 0
      ? { id: ctx.summaryId, sessionId: ctx.sessionId, role: 'system', parts, ts: ctx.now }
      : undefined;
    return { summary, outcome };
  }
}
