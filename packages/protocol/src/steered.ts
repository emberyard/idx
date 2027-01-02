import type { DriverMessage } from './driver.js';

/**
 * Ticket 1956: messages a driver handed (or is handing) to a running turn, for the CLIs that cannot give one back once they have it (Codex
 * `turn/steer`, OpenCode `_session/steering`). Each one shows as queued until something proves the agent took it, so a Stop can return what
 * it never took. A row leaves here exactly once: delivered, returned to the person, or (failed turn) left to the host's own queue.
 */
export interface SteeredRow { id: string; text: string; images: string[] }
interface Entry { message: DriverMessage; row: SteeredRow; state: 'held' | 'sending' | 'accepted'; turnDone: boolean }

export interface SteeredOut {
  message: (m: DriverMessage) => void;
  returned: (r: SteeredRow & { maybeRead: boolean }) => void;
  /** The row as it is written on delivery (where it stands in the chat is each driver's to say). Default: where it was sent. */
  delivering?: (m: DriverMessage) => DriverMessage;
}

export class SteeredMessages {
  readonly #all = new Map<string, Entry>();
  readonly #out: SteeredOut;

  constructor(out: SteeredOut) { this.#out = out; }

  /** Shows the message as queued. Nothing has gone to the CLI yet. */
  hold(message: DriverMessage, row: SteeredRow): void {
    this.#all.set(row.id, { message, row, state: 'held', turnDone: false });
    this.#out.message({ ...message, queued: true, queuedAs: 'next' });
  }

  has(id: string): boolean { return this.#all.has(id); }

  /** The request that carries it has left: from here the CLI may have it. */
  sending(id: string): void { this.#set(id, 'sending'); }

  /** The CLI answered that it did not take it: it waits for the next turn. */
  refused(id: string): void { this.#set(id, 'held'); }

  /** The CLI said it has it, but not yet that the agent read it. Its turn already over and well = read. */
  accepted(id: string): void {
    if (this.#all.get(id)?.turnDone) this.delivered(id);
    else this.#set(id, 'accepted');
  }

  delivered(id: string): void {
    const e = this.#all.get(id);
    if (!e) return;
    this.#all.delete(id);
    this.#out.message(this.#out.delivering?.(e.message) ?? e.message);
  }

  /** The CLI echoed a user message without our id: the oldest one on its way with these words. */
  deliveredByText(texts: readonly string[]): void {
    for (const e of this.#all.values()) {
      if (e.state !== 'held' && texts.includes(e.row.text)) { this.delivered(e.row.id); return; }
    }
  }

  /** The agent took its next step: it has read what the CLI accepted before it. */
  stepped(): void {
    for (const e of [...this.#all.values()]) if (e.state === 'accepted') this.delivered(e.row.id);
  }

  /**
   * `done` = the turn ran to its end: what the CLI accepted was read. `stopped` = the person cut it: everything not proven read goes back
   * (`keepHeld`: a redirect, where what the CLI never took still goes next). `failed` = the host pauses its queued rows itself.
   */
  turnEnded(outcome: 'done' | 'stopped' | 'failed', keepHeld = false): void {
    if (outcome === 'failed') { this.#all.clear(); return; }
    for (const e of [...this.#all.values()]) {
      if (outcome === 'stopped') {
        if (keepHeld && e.state === 'held') continue;
        this.giveBack(e.row.id);
      } else if (e.state === 'accepted') this.delivered(e.row.id);
      else if (e.state === 'sending') e.turnDone = true;
    }
  }

  /** IDX-2065: taken back by the app to be sent again at once (Send now). No event: the caller owns it from here. False = already read or gone. */
  reclaim(id: string): boolean { return this.#all.delete(id); }

  /** Back to the person (a Stop that fell before this one was handed over). */
  giveBack(id: string): void {
    const e = this.#all.get(id);
    if (!e) return;
    this.#all.delete(id);
    this.#out.returned({ ...e.row, maybeRead: e.state !== 'held' });
  }

  #set(id: string, state: Entry['state']): void {
    const e = this.#all.get(id);
    if (e) e.state = state;
  }
}
