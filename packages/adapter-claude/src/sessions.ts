import { classifyUserText } from '@idx/protocol/cli-markup';
import { INTERRUPT } from '@idx/protocol/config';
import type { DriverMessage, Part } from '@idx/protocol/driver';
import { blockToPart, isObj, toolResultBlocks, userText } from './mapper.js';
import { realSessionFns, type SessionStoreFns } from './transport.js';

export interface ClaudeSessionSummary {
  providerSessionId: string;
  title: string;
  lastModified: number;
  cwd?: string | undefined;
  gitBranch?: string | undefined;
  createdAt?: number | undefined;
  firstPrompt?: string | undefined;
}

/**
 * IDX-63: where a conversation's transcript stands. `leaf` is the uuid of its newest main-chain entry: when it moves
 * without IDX having written, another process (a terminal `claude --resume`) added turns.
 */
export interface TranscriptMark {
  lastModified: number; fileSize: number; leaf: string | null; rows?: number | undefined;
  /** IDX-77: the main chain's newest uuids (bounded): a known leaf missing from them = the terminal branched. */
  ids?: string[] | undefined;
}
/** IDX-77: uuids kept per mark. */
export const TRANSCRIPT_MARK_IDS = 400;

export async function transcriptMark(
  providerSessionId: string,
  opts: { dir?: string | undefined; fns?: SessionStoreFns | undefined; known?: TranscriptMark | undefined } = {},
): Promise<TranscriptMark | undefined> {
  const fns = opts.fns ?? realSessionFns;
  const info = await fns.getSessionInfo(providerSessionId, opts.dir === undefined ? undefined : { dir: opts.dir });
  if (info === undefined) return undefined;
  const fileSize = info.fileSize ?? 0;
  // Unchanged file: no need to read the transcript again.
  if (opts.known && opts.known.lastModified === info.lastModified && opts.known.fileSize === fileSize) return opts.known;
  const rows = await fns.getSessionMessages(providerSessionId, opts.dir === undefined ? undefined : { dir: opts.dir });
  return { lastModified: info.lastModified, fileSize, leaf: rows.at(-1)?.uuid ?? null, rows: rows.length, ids: rows.slice(-TRANSCRIPT_MARK_IDS).map((r) => r.uuid) };
}

export async function listClaudeSessions(
  opts: { dir?: string; limit?: number; offset?: number } = {},
  fns: SessionStoreFns = realSessionFns,
): Promise<ClaudeSessionSummary[]> {
  const rows = await fns.listSessions({ ...opts, includeProgrammatic: true });
  return rows.map((r) => ({
    providerSessionId: r.sessionId, title: r.customTitle ?? r.summary, lastModified: r.lastModified,
    cwd: r.cwd, gitBranch: r.gitBranch, createdAt: r.createdAt, firstPrompt: r.firstPrompt,
  }));
}

export interface ClaudeHistory {
  messages: DriverMessage[];
  checkpoints: Array<{ messageId: string; checkpointId: string }>;
  /** IDX-145: the main chain starts at a compaction (its summary row): fewer rows than before is not a rewind. */
  compacted: boolean;
}

/**
 * IDX-144/145: rows the CLI writes for itself, never part of the conversation the user sees: the compaction summary
 * (`isCompactSummary`, sent to the model only) and meta rows (`isMeta` / the SDK's `is_meta`: the local-command
 * caveat, image source notes, skill bodies). Flags as the SDK's getSessionMessages returns them (Agent SDK 0.3.x).
 */
export function isCliInternalRow(row: object): boolean {
  const r = row as { isCompactSummary?: unknown; isMeta?: unknown; is_meta?: unknown; isVisibleInTranscriptOnly?: unknown };
  return r.isCompactSummary === true || r.isMeta === true || r.is_meta === true;
}

/** IDX-224: the base64 image blocks of a user row, in order (the CLI keeps pasted screenshots in its record this way). */
export function imageBlocks(content: unknown): Array<{ mediaType: string; data: string }> {
  if (!Array.isArray(content)) return [];
  return content.flatMap((b) => {
    if (!isObj(b) || b.type !== 'image' || !isObj(b.source) || b.source.type !== 'base64') return [];
    const { media_type: mediaType, data } = b.source;
    return typeof mediaType === 'string' && typeof data === 'string' && data.length > 0 ? [{ mediaType, data }] : [];
  });
}

/** Saves image bytes somewhere durable (the host's image folder) and returns the path; null when it cannot. */
export type SaveImage = (bytes: Buffer, mediaType: string) => Promise<string | null>;

export async function loadClaudeHistory(
  providerSessionId: string,
  sessionId: string,
  opts: { now?: () => number; fns?: SessionStoreFns; dir?: string | undefined; saveImage?: SaveImage | undefined } = {},
): Promise<ClaudeHistory> {
  const fns = opts.fns ?? realSessionFns;
  const now = opts.now ?? Date.now;
  const rows = await fns.getSessionMessages(providerSessionId, opts.dir === undefined ? undefined : { dir: opts.dir });
  const messages: DriverMessage[] = [];
  const checkpoints: ClaudeHistory['checkpoints'] = [];
  const assistantAt = new Map<string, number>();
  let compacted = false;
  for (const row of rows) {
    if (row.parent_tool_use_id !== null) continue;
    if ((row as { isCompactSummary?: unknown }).isCompactSummary === true) compacted = true;
    if (isCliInternalRow(row)) continue;
    const msg = isObj(row.message) ? row.message : {};
    if (row.type === 'assistant') {
      const id = typeof msg.id === 'string' ? msg.id : row.uuid;
      const parts = (Array.isArray(msg.content) ? msg.content : []).map(blockToPart).filter((p): p is Part => p !== undefined);
      if (parts.length === 0) continue;
      const at = assistantAt.get(id);
      const prev = at === undefined ? undefined : messages[at];
      if (at === undefined || prev === undefined) {
        assistantAt.set(id, messages.length);
        messages.push({ id, sessionId, role: 'assistant', parts, ts: now() });
      } else {
        messages[at] = { ...prev, parts: [...prev.parts, ...parts] };
      }
    } else if (row.type === 'user') {
      const results = toolResultBlocks(msg.content);
      if (results.length > 0) {
        for (const r of results) {
          messages.push({ id: `tool:${r.id}`, sessionId, role: 'tool', ts: now(), parts: [{ type: 'tool_result', id: r.id, output: r.output, isError: r.isError }] });
        }
        continue;
      }
      const text = userText(msg.content);
      // IDX-224: images the person sent live in the CLI's record as base64; they become files in IDX's folder, so a chat
      // opened from the terminal (or resumed) shows its screenshots instead of silently dropping them.
      const images: Part[] = [];
      for (const img of opts.saveImage ? imageBlocks(msg.content) : []) {
        const path = await opts.saveImage!(Buffer.from(img.data, 'base64'), img.mediaType).catch(() => null);
        if (path) images.push({ type: 'image', path });
      }
      if (text.length === 0 && images.length === 0) continue;
      if (text.length === 0) {
        messages.push({ id: row.uuid, sessionId, role: 'user', ts: now(), parts: images });
        checkpoints.push({ messageId: row.uuid, checkpointId: row.uuid });
        continue;
      }
      // IDX-144: the CLI's own rows (a slash command's output, `!` bash, `#` memory, injected context) are calm
      // system lines or nothing, never a user bubble with raw tags.
      const cli = classifyUserText(text);
      if (cli.kind === 'hidden') continue;
      // IDX-221: a turn stopped in the terminal: the same quiet row IDX shows for its own Stop.
      if (cli.kind === 'interrupt') {
        messages.push({ id: row.uuid, sessionId, role: 'system', ts: now(), parts: [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }] });
        continue;
      }
      if (cli.kind === 'notice') {
        messages.push({ id: row.uuid, sessionId, role: 'system', ts: now(), parts: [{
          type: 'notice', kind: 'info', title: cli.title, ...(cli.detail ? { detail: cli.detail } : {}), ...(cli.tone === 'error' ? { tone: 'error' as const } : {}),
        }] });
        continue;
      }
      messages.push({ id: row.uuid, sessionId, role: 'user', ts: now(), parts: [{ type: 'text', text: cli.text }, ...images] });
      checkpoints.push({ messageId: row.uuid, checkpointId: row.uuid });
    }
  }
  return { messages, checkpoints, compacted };
}
