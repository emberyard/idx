import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { MID_RUN } from '@idx/protocol/config';

/**
 * IDX-739: the mid-run guarantee for Claude. A message the person sent while the agent worked is folded into the running turn at its next
 * step. If the turn then ends with no reply text written after the CLI read that message, the agent is asked once to answer it.
 *
 * Rules only: "read" is the CLI's own replay of the message; "answered" is any reply text from the main thread after that replay. It never
 * judges whether the reply was good, and it never looks inside the message.
 */
export class MidRunTracker {
  /** Messages the CLI read mid-run and no reply text has followed: id -> what they said. */
  readonly #unanswered = new Map<string, string>();
  #asked = false;
  /** The main thread's latest reply text, to tell text the hook sees but the driver has not processed yet. */
  #lastText = '';

  /** The CLI read a message that was waiting (queued) while the turn ran. */
  noteRead(id: string, text: string): void {
    const t = text.trim();
    if (t !== '') this.#unanswered.set(id, t);
  }

  /** The person withdrew a waiting message (it will never be read). */
  noteRemoved(id: string): void { this.#unanswered.delete(id); }

  /** The main thread wrote reply text: anything read before it has had its answer. */
  noteReply(text: string): void {
    if (text.trim() === '') return;
    this.#lastText = text.trim();
    this.#unanswered.clear();
  }

  /** The turn ended (a result), or the process went away: the next turn starts clean. */
  reset(): void {
    this.#unanswered.clear();
    this.#asked = false;
    this.#lastText = '';
  }

  get pending(): number { return this.#unanswered.size; }

  /**
   * At the turn's Stop: the quotes to ask about, once per turn, or null. `lastAssistantMessage` is the CLI's own copy of the last reply text:
   * when it differs from the last one seen here, reply text arrived that the driver has not processed yet, so it counts as an answer.
   */
  takeAsk(opts: { stopHookActive: boolean; lastAssistantMessage?: string | undefined }): string[] | null {
    if (this.#asked || opts.stopHookActive || this.#unanswered.size === 0) return null;
    const last = opts.lastAssistantMessage?.trim() ?? '';
    if (last !== '' && last !== this.#lastText) { this.#unanswered.clear(); return null; }
    this.#asked = true;
    const quotes = [...this.#unanswered.values()].map((q) => oneLine(q));
    this.#unanswered.clear();
    return quotes;
  }
}

const oneLine = (t: string): string => {
  const flat = t.replace(/\s+/g, ' ').trim();
  return flat.length > MID_RUN.quoteMaxChars ? `${flat.slice(0, MID_RUN.quoteMaxChars - 1)}…` : flat;
};

/**
 * Stop hook: holds the turn open once when a message read mid-run got no reply text. The agent is told what to answer; `onAsk` lets the
 * driver leave a quiet one-line note in the chat. The hook never throws and never blocks twice.
 */
export function midRunStopHook(tracker: MidRunTracker, onAsk?: (quotes: readonly string[]) => void): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'Stop') return { continue: true };
    // The driver reads the CLI's output on its own schedule: let anything already printed be processed before judging.
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    const quotes = tracker.takeAsk({ stopHookActive: input.stop_hook_active === true, lastAssistantMessage: input.last_assistant_message });
    if (quotes === null) return { continue: true };
    try { onAsk?.(quotes); } catch { /* the note is a convenience */ }
    return { decision: 'block', reason: MID_RUN.reask(quotes) };
  };
}
