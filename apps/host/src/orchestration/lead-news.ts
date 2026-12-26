import { CHAT_LINK, chatLinkMarkdown } from '@idx/protocol/config-chat-links';
import { LEAD } from '@idx/protocol/config-lead';
import type { Db } from '../db/database.js';

/** A lead chat that can be told now, one to try again later, or one that is never told (stopped, archived, gone). */
export type LeadState = 'idle' | 'busy' | 'never';

export interface LeadNewsDeps {
  db: Db;
  log: (m: string, e?: unknown) => void;
  /** The setting "Tell the lead chat about its workers". */
  on: () => boolean;
  state: (mainId: string) => LeadState;
  /** `text` is the line the chat shows; `context` goes to the agent only. */
  send: (mainId: string, text: string, context: string) => Promise<unknown>;
}

/** `end`: the worker finished or failed. `needs`: it waits for the person. */
export type NewsKind = 'end' | 'needs';
export interface News { childId: string; kind: NewsKind; task: string; failed?: boolean | undefined; stopped?: boolean | undefined; said?: string | undefined; sessionId?: string | null | undefined }

/**
 * ticket 1889: an idle lead chat is told that a worker ended or asks something. News that arrives close together goes in ONE message, sent
 * only while the lead is idle. What was told is written down BEFORE the send, so it is never said twice, a restart included (a send that
 * fails is not tried again; the card is in the chat either way). News not yet told when the app quits is dropped: nothing is sent at launch.
 */
export class LeadNews {
  private readonly pending = new Map<string, Map<string, News>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly d: LeadNewsDeps) {
    d.db.exec('CREATE TABLE IF NOT EXISTS orch_lead_told (child_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (child_id, kind))');
  }

  add(mainId: string, news: News): void {
    if (!this.d.on() || this.d.db.prepare('SELECT 1 FROM orch_lead_told WHERE child_id = ? AND kind = ?').get(news.childId, news.kind)) return;
    let list = this.pending.get(mainId);
    if (!list) this.pending.set(mainId, (list = new Map()));
    list.set(`${news.childId}:${news.kind}`, news);
    this.soon(mainId);
  }

  /** It no longer applies (answered, reopened, stopped). `again`: a later one of this kind is new news. */
  drop(childId: string, kind: NewsKind, again = false): void {
    for (const list of this.pending.values()) list.delete(`${childId}:${kind}`);
    if (again) this.d.db.prepare('DELETE FROM orch_lead_told WHERE child_id = ? AND kind = ?').run(childId, kind);
  }

  /** The lead read its workers itself: nothing left to tell. */
  read(mainId: string): void {
    for (const news of this.pending.get(mainId)?.values() ?? []) this.told(news);
    this.pending.delete(mainId);
  }

  /** The lead's turn may have ended. */
  moved(sessionId: string): void { if (this.pending.has(sessionId)) this.soon(sessionId); }

  sweep(): void { for (const id of this.pending.keys()) this.soon(id); }

  close(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.pending.clear();
  }

  private told(news: News): void {
    this.d.db.prepare('INSERT OR IGNORE INTO orch_lead_told (child_id, kind) VALUES (?, ?)').run(news.childId, news.kind);
  }

  private soon(mainId: string): void {
    if (this.timers.has(mainId)) return;
    const t = setTimeout(() => { this.timers.delete(mainId); this.flush(mainId); }, LEAD.news.batchMs);
    t.unref?.();
    this.timers.set(mainId, t);
  }

  private flush(mainId: string): void {
    try {
      const all = [...(this.pending.get(mainId)?.values() ?? [])];
      const state = all.length === 0 || !this.d.on() ? 'never' : this.d.state(mainId);
      if (state === 'busy') return;
      this.pending.delete(mainId);
      if (state === 'never') return;
      for (const news of all) this.told(news);
      const c = LEAD.news;
      const blocks = all.map((n) => {
        const link = n.sessionId ? chatLinkMarkdown(n.task, n.sessionId) : null;
        return [
          n.kind === 'needs' ? c.asks(n.task) : n.stopped ? c.stopped(n.task) : n.failed ? c.failed(n.task) : c.finished(n.task),
          c.workerId(n.childId),
          ...(link ? [CHAT_LINK.copy.sourceLine(link)] : []),
          ...(n.said ? [c.said, n.said.slice(0, c.saidChars)] : []),
        ].join('\n');
      });
      const ends = all.filter((n) => n.kind === 'end');
      const line = c.line(ends.filter((n) => !n.failed && !n.stopped).length, ends.filter((n) => n.failed).length, all.filter((n) => n.kind === 'needs').length, ends.filter((n) => n.stopped).length);
      void this.d.send(mainId, line, [c.head, ...blocks].join('\n\n')).catch((e: unknown) => this.d.log(`orchestration: could not tell lead ${mainId}`, e));
    } catch (e) { this.d.log(`orchestration: lead news ${mainId}`, e); }
  }
}
