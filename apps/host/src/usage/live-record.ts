import { ACCOUNT_KIND_INFO, type AccountKindId } from '@idx/protocol/config';
import type { ApiUsage } from '@idx/protocol/driver';
import type { Part } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { MessageLedger } from './message-ledger.js';

type UsagePart = Extract<Part, { type: 'usage' }>;

/** The chat a reply belongs to (ids only). */
export interface LiveSession { id: string; kind: string; projectId: string; profileId: string }

export interface LiveRecorderDeps {
  ledger: MessageLedger;
  db: Db;
  now: () => number;
  /** The account's kind (for the plan label and the agent). A throwing or absent lookup leaves them unknown (null). */
  account?: ((profileId: string) => { kind: AccountKindId } | undefined) | undefined;
}

/**
 * IDX-1595 (a): the lasting ledger's live source, for chats the app runs. Claude reports every reply as it streams (`apiUsage`): one row per
 * message id, a helper's reply attributed to the helper. An agent that reports only a whole turn (Grok, Gemini, Cursor, Antigravity, Codex) gets one
 * row per turn. If a Claude turn ends with no per-reply report at all, its whole-turn figure is kept as ONE row flagged "includes helpers", and
 * the file reader drops that row once it holds the same chat's per-reply rows (so the turn is not counted twice).
 */
export class LiveRecorder {
  /** Per chat: per-reply reports seen since the last turn row. */
  readonly #seen = new Map<string, number>();
  readonly #work = new Map<string, { at: number; id: string | null }>();

  constructor(private readonly d: LiveRecorderDeps) {}

  #who(s: LiveSession, profileId?: string): { accountId: string; plan: string | null; agent: string } {
    const id = profileId ?? s.profileId;
    let kind: AccountKindId | undefined;
    try { kind = this.d.account?.(id)?.kind; } catch { kind = undefined; }
    const info = kind ? ACCOUNT_KIND_INFO[kind] : undefined;
    return { accountId: id, plan: info?.label ?? null, agent: info?.agent === 'antigravity' ? 'agy' : s.kind };
  }

  #workItem(sessionId: string): string | null {
    const now = this.d.now();
    const hit = this.#work.get(sessionId);
    if (hit && now - hit.at < 30_000) return hit.id;
    let id: string | null = null;
    try { id = (this.d.db.prepare("SELECT work_item_id AS w FROM work_item_chats WHERE session_id = ? ORDER BY (role = 'owner') DESC LIMIT 1").get(sessionId) as { w: string } | undefined)?.w ?? null; } catch { id = null; }
    this.#work.set(sessionId, { at: now, id });
    if (this.#work.size > 500) this.#work.delete(this.#work.keys().next().value!);
    return id;
  }

  /** One streamed reply of a chat's agent (Claude today). The same `messageId` again updates the row (the larger output wins). */
  api(s: LiveSession, u: ApiUsage): void {
    if (!this.d.ledger.enabled()) return;
    const w = this.#who(s);
    this.#seen.set(s.id, (this.#seen.get(s.id) ?? 0) + 1);
    this.d.ledger.upsert({
      key: `claude:${u.messageId}`, ts: this.d.now(), agent: w.agent, accountId: w.accountId, plan: w.plan, model: u.model,
      inTokens: u.inputTokens, outTokens: u.outputTokens, cacheWriteTokens: u.cacheWriteTokens, cacheWrite1hTokens: u.cacheWrite1hTokens, cacheReadTokens: u.cacheReadTokens,
      source: 'app', chatId: s.id, projectId: s.projectId, workItemId: this.#workItem(s.id),
      role: u.helperId ? 'helper' : 'main', helperId: u.helperId ?? null,
    });
  }

  /** A finished turn's usage part. Idempotent by the chat message id. */
  turn(s: LiveSession, messageId: string, part: UsagePart, ts: number): void {
    const hadReplies = (this.#seen.get(s.id) ?? 0) > 0;
    this.#seen.delete(s.id);
    if (!this.d.ledger.enabled()) return;
    if (s.kind === 'claude' && hadReplies) return; // every reply of this turn is already a row of its own
    const w = this.#who(s, part.profileId);
    // The turn's prompt as the agent counts it holds its cache parts: take them out so the four kinds stay apart. Not reported = null.
    const cr = part.cacheReadTokens ?? null;
    const cw = part.cacheWriteTokens ?? null;
    const input = part.inputTokens === undefined ? null : Math.max(0, part.inputTokens - (cr ?? 0) - (cw ?? 0));
    const claude = s.kind === 'claude';
    this.d.ledger.upsert({
      key: claude ? `app:claude-turn:${messageId}` : `app:${w.agent}:${messageId}`, ts, agent: w.agent, accountId: w.accountId, plan: w.plan, model: part.model ?? null,
      inTokens: input, outTokens: part.outputTokens, cacheWriteTokens: cw, cacheReadTokens: cr,
      source: 'app', chatId: s.id, projectId: s.projectId, workItemId: this.#workItem(s.id), role: 'main', includesHelpers: claude,
    });
  }
}
