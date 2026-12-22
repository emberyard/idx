import { randomUUID } from 'node:crypto';
import { OPEN_CHAT_ASK } from '@idx/protocol/config';

/** ticket 1879: `opened` = the app switched to it; `noticed` = it left the person alone and put a notice up; `unconfirmed` = no answer. */
export type OpenChatOutcome = 'opened' | 'noticed' | 'unconfirmed';

/** Asks the app to show a chat or project, then waits for it to say what it did. A second answer for one request is ignored. */
export class OpenChatHub {
  private readonly pending = new Map<string, { resolve: (o: OpenChatOutcome) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly d: {
    broadcast: (event: { projectId: string; sessionId?: string | undefined; requestId: string }) => void;
    timeoutMs?: number;
    newId?: () => string;
  }) {}

  ask(p: { projectId: string; sessionId?: string | undefined }): Promise<OpenChatOutcome> {
    const requestId = this.d.newId?.() ?? randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(requestId); resolve('unconfirmed'); }, this.d.timeoutMs ?? OPEN_CHAT_ASK.waitMs);
      this.pending.set(requestId, { resolve, timer });
      this.d.broadcast({ ...p, requestId });
    });
  }

  answer(requestId: string, outcome: Exclude<OpenChatOutcome, 'unconfirmed'>): void {
    const wait = this.pending.get(requestId);
    if (!wait) return;
    clearTimeout(wait.timer);
    this.pending.delete(requestId);
    wait.resolve(outcome);
  }
}
