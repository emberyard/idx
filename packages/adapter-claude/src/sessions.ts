import { open } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { classifyUserText } from '@idx/protocol/cli-markup';
import type { HelperSeen } from './helper-rows.js';
import { AGENT_ACTIVITY, INTERRUPT } from '@idx/protocol/config';
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DriverMessage, Part, ToolImage } from '@idx/protocol/driver';
import { blockToPart, isObj, toolResultBlocks, userText } from './mapper.js';
import type { Rows } from './transcript-read.js';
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
  // Ticket 1983: ids and order only, and only the end of a large file when it simply carries on from `known`.
  const since = opts.known?.rows === undefined ? undefined : { fileSize: opts.known.fileSize, leaf: opts.known.leaf };
  const rows = await fns.getSessionMessages(providerSessionId, { ...(opts.dir === undefined ? {} : { dir: opts.dir }), ...{ bare: true, since } }) as Rows;
  const at = { lastModified: info.lastModified, fileSize, leaf: rows.at(-1)?.uuid ?? null };
  if (rows.tail) {
    const added = rows.slice(rows.length - rows.tail.added).map((r) => r.uuid);
    return { ...at, rows: opts.known!.rows! + added.length, ids: [...(opts.known!.ids ?? []), ...added].slice(-TRANSCRIPT_MARK_IDS) };
  }
  return { ...at, rows: rows.length, ids: rows.slice(-TRANSCRIPT_MARK_IDS).map((r) => r.uuid) };
}

/** A prompt a transcript shows the agent took: the sender's uuid, its words, and when the CLI wrote it (0 = the row does not say). */
export interface SeenPrompt { id: string; text: string; ts: number }

/**
 * ticket 1915: a transcript row as a prompt, or nothing. A user row carries the uuid IDX sent; a message folded into a running turn is an
 * `attachment` row of type `queued_command` that names that uuid as `source_uuid`.
 */
export function seenPrompt(row: unknown): SeenPrompt | undefined {
  if (!isObj(row) || row.isSidechain === true || isCliInternalRow(row)) return undefined;
  const a = isObj(row.attachment) ? row.attachment : undefined;
  if (row.type === 'attachment') {
    if (a?.type !== 'queued_command' || a.commandMode !== 'prompt' || typeof a.source_uuid !== 'string') return undefined;
    return { id: a.source_uuid, text: userText(a.prompt), ts: rowTime(row, 0) };
  }
  const msg = isObj(row.message) ? row.message : {};
  if (row.type !== 'user' || typeof row.uuid !== 'string' || toolResultBlocks(msg.content).length > 0) return undefined;
  return { id: row.uuid, text: userText(msg.content), ts: rowTime(row, 0) };
}

/** Every prompt of a transcript file, in order; null when the file cannot be read. */
export async function transcriptPrompts(path: string): Promise<SeenPrompt[] | null> {
  const out: SeenPrompt[] = [];
  try {
    for await (const line of createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })) {
      if (!line.includes('"user"') && !line.includes('queued_command')) continue;
      let row: unknown;
      try { row = JSON.parse(line); } catch { continue; }
      const p = seenPrompt(row);
      if (p) out.push(p);
    }
  } catch { return null; }
  return out;
}

/** One conversation line added to a transcript: its chain uuid and the id IDX stores it under. */
export interface AppendedRow { uuid: string; key: string }

/**
 * ticket 1915: the conversation lines between two sizes of a transcript file, so the end of a turn reads only what that turn wrote.
 * Null = cannot tell from these bytes (a cut or unreadable line, a compaction): the caller reads the transcript the full way.
 */
export async function appendedRows(path: string, from: number, to: number): Promise<AppendedRow[] | null> {
  let text: string;
  try {
    const file = await open(path, 'r');
    try {
      const buf = Buffer.alloc(to - from);
      const { bytesRead } = await file.read(buf, 0, buf.length, from);
      if (bytesRead !== buf.length) return null;
      text = buf.toString('utf8');
    } finally { await file.close(); }
  } catch { return null; }
  if (!text.endsWith('\n')) return null;
  const out: AppendedRow[] = [];
  for (const line of text.slice(0, -1).split('\n')) {
    let row: unknown;
    try { row = JSON.parse(line); } catch { return null; }
    if (!isObj(row)) return null;
    if (row.isCompactSummary === true || row.subtype === 'compact_boundary') return null;
    if ((row.type !== 'user' && row.type !== 'assistant') || row.isSidechain === true || isCliInternalRow(row) || typeof row.uuid !== 'string') continue;
    const msg = isObj(row.message) ? row.message : {};
    if (row.type === 'assistant') { out.push({ uuid: row.uuid, key: typeof msg.id === 'string' ? msg.id : row.uuid }); continue; }
    const result = toolResultBlocks(msg.content).at(-1);
    if (result) { out.push({ uuid: row.uuid, key: `tool:${result.id}` }); continue; }
    const words = userText(msg.content);
    if (words !== '' && classifyUserText(words).kind === 'hidden') continue;
    out.push({ uuid: row.uuid, key: row.uuid });
  }
  return out;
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
  /** Ticket 757: the latest compaction summary text. Not included in `messages`. */
  compactSummary: string | null;
  /**
   * IDX-270: the steps of every sub-agent run (assistant steps and their tool results), each tagged with the Agent call it ran
   * under (`parentToolUseId`). Kept apart from `messages` so "what is new since the chat last looked" stays about the main chain.
   */
  subagentMessages: DriverMessage[];
  /** Ticket 1998: with `helperSeen`, call once `subagentMessages` are stored: they are not read again. */
  helpersStored?: (() => void) | undefined;
}

/** The time a transcript row says it was written (the SDK passes the CLI's `timestamp` through), else `fallback`. */
const rowTime = (row: object, fallback: number): number => {
  const t = (row as { timestamp?: unknown }).timestamp;
  const ms = typeof t === 'string' ? Date.parse(t) : typeof t === 'number' ? t : NaN;
  return Number.isFinite(ms) ? ms : fallback;
};

/**
 * IDX-270: sub-agent rows as the same messages the live mapper writes (an assistant step per message id, a tool message per
 * result, the agent's own prompt skipped: it is on the Agent call). `parent` is the Agent call the rows run under when a row
 * does not say (it always does in the SDK's sub-agent reader).
 */
export function subagentRowsToMessages(rows: readonly SessionMessage[], sessionId: string, now: () => number): DriverMessage[] {
  const out: DriverMessage[] = [];
  const assistantAt = new Map<string, number>();
  for (const row of rows) {
    const parent = row.parent_tool_use_id;
    if (parent === null || parent === undefined || isCliInternalRow(row)) continue;
    const msg = isObj(row.message) ? row.message : {};
    const ts = rowTime(row, now());
    if (row.type === 'assistant') {
      const id = typeof msg.id === 'string' ? msg.id : row.uuid;
      const parts = (Array.isArray(msg.content) ? msg.content : []).map(blockToPart).filter((p): p is Part => p !== undefined && !(p.type === 'thinking' && p.text.trim() === ''));
      if (parts.length === 0) continue;
      const at = assistantAt.get(id);
      const prev = at === undefined ? undefined : out[at];
      if (at === undefined || prev === undefined) {
        assistantAt.set(id, out.length);
        out.push({ id, sessionId, role: 'assistant', parts, ts, parentToolUseId: parent });
      } else {
        out[at] = { ...prev, parts: [...prev.parts, ...parts] };
      }
    } else if (row.type === 'user') {
      for (const r of toolResultBlocks(msg.content)) {
        out.push({ id: `tool:${r.id}`, sessionId, role: 'tool', ts, parts: [{ type: 'tool_result', id: r.id, output: r.output, isError: r.isError }], parentToolUseId: parent });
      }
    }
  }
  return out;
}

const startsAgent = (row: SessionMessage): boolean =>
  row.type === 'assistant' && isObj(row.message) && Array.isArray(row.message.content)
  && row.message.content.some((b) => isObj(b) && b.type === 'tool_use' && typeof b.name === 'string' && (AGENT_ACTIVITY.subagentTools as readonly string[]).includes(b.name));

/**
 * IDX-144/145: rows the CLI writes for itself, never part of the conversation the user sees: the compaction summary
 * (`isCompactSummary`, sent to the model only) and meta rows (`isMeta` / the SDK's `is_meta`: the local-command
 * caveat, image source notes, skill bodies). Flags as the SDK's getSessionMessages returns them (Agent SDK 0.3.x).
 */
/** Ticket 757: the text of a compaction-summary row, or null when the row is not one. */
export function compactSummaryText(row: object): string | null {
  if ((row as { isCompactSummary?: unknown }).isCompactSummary !== true) return null;
  const message = (row as { message?: { content?: unknown } }).message;
  const content = message?.content;
  if (typeof content === 'string') return content.trim() || null;
  if (!Array.isArray(content)) return null;
  const text = content.flatMap((b) => {
    if (typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'text' && typeof (b as { text?: unknown }).text === 'string') return [(b as { text: string }).text];
    return [];
  }).join('\n').trim();
  return text || null;
}

/**
 * ticket 1936: the newest compaction summary in a transcript file, read backwards from its end in chunks (it was just written, so it is near
 * the end). The whole conversation is never parsed. Null = none within `maxBytes`, or the file cannot be read.
 */
export async function latestCompactSummary(path: string, chunkBytes = 1 << 20, maxBytes = 32 << 20): Promise<string | null> {
  try {
    const file = await open(path, 'r');
    try {
      let end = (await file.stat()).size;
      let read = 0;
      // The first part of a line cut by the chunk edge, kept for the chunk before it.
      let rest = Buffer.alloc(0);
      while (end > 0 && read < maxBytes) {
        const from = Math.max(0, end - chunkBytes);
        const chunk = Buffer.alloc(end - from);
        if ((await file.read(chunk, 0, chunk.length, from)).bytesRead !== chunk.length) return null;
        read += chunk.length;
        end = from;
        const data = Buffer.concat([chunk, rest]);
        const cut = from === 0 ? -1 : data.indexOf(10);
        if (from > 0 && cut < 0) { rest = data; continue; }
        rest = from === 0 ? Buffer.alloc(0) : data.subarray(0, cut + 1);
        const lines = data.subarray(cut + 1).toString('utf8').split('\n');
        for (let i = lines.length - 1; i >= 0; i--) {
          if (!lines[i]!.includes('"isCompactSummary"')) continue;
          let row: unknown;
          try { row = JSON.parse(lines[i]!); } catch { continue; }
          const text = isObj(row) ? compactSummaryText(row) : null;
          if (text) return text;
        }
      }
      return null;
    } finally { await file.close(); }
  } catch { return null; }
}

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
  opts: { now?: () => number; fns?: SessionStoreFns; dir?: string | undefined; saveImage?: SaveImage | undefined; helperSeen?: HelperSeen | undefined } = {},
): Promise<ClaudeHistory> {
  const fns = opts.fns ?? realSessionFns;
  const now = opts.now ?? Date.now;
  const read = await fns.getSessionMessages(providerSessionId, opts.dir === undefined ? undefined : { dir: opts.dir }) as Rows;
  // Ticket 1983: rows before `wholeFrom` carry ids only (the chat already holds them): they are not turned into messages.
  const rows = read.wholeFrom ? read.slice(read.wholeFrom) : read;
  // A read of the end alone cannot say whether an earlier turn started a sub-agent: their files are looked for either way.
  const agents = read.tail !== undefined || read.some(startsAgent);
  const messages: DriverMessage[] = [];
  const checkpoints: ClaudeHistory['checkpoints'] = [];
  const assistantAt = new Map<string, number>();
  let compacted = false;
  let compactSummary: string | null = null;
  // IDX-270: an older CLI wrote sub-agent steps into the main record (tagged with their Agent call): they are restored, not dropped.
  const inline = rows.filter((r) => r.parent_tool_use_id !== null);
  // Asked of every row read, not only the ones turned into messages.
  for (const row of read) {
    if (row.parent_tool_use_id !== null || (row as { isCompactSummary?: unknown }).isCompactSummary !== true) continue;
    compacted = true;
    compactSummary = compactSummaryText(row) ?? compactSummary;
  }
  for (const row of rows) {
    if (row.parent_tool_use_id !== null) continue;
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
          // ticket 271: pictures a tool returned live in the CLI's record as base64; they become files, like the ones the person sent.
          const images: ToolImage[] = [];
          for (const img of opts.saveImage ? r.images : []) {
            const path = await opts.saveImage!(Buffer.from(img.data, 'base64'), img.mediaType).catch(() => null);
            if (path) images.push({ path, mime: img.mediaType });
          }
          messages.push({ id: `tool:${r.id}`, sessionId, role: 'tool', ts: now(), parts: [{ type: 'tool_result', id: r.id, output: r.output, isError: r.isError, ...(images.length > 0 ? { images } : {}) }] });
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
  const helpers = await readSubagents(providerSessionId, sessionId, agents, inline, { fns, now, dir: opts.dir, seen: opts.helperSeen });
  return { messages, checkpoints, compacted, compactSummary, subagentMessages: helpers.messages, helpersStored: helpers.stored };
}

/** IDX-270: the sub-agent runs of a conversation: the CLI's `subagents/agent-<id>.jsonl` files (when the chat ran any), plus any inline rows. Never throws: a missing file loses only that run's steps. */
async function readSubagents(
  providerSessionId: string, sessionId: string, agents: boolean, inline: readonly SessionMessage[],
  o: { fns: SessionStoreFns; now: () => number; dir: string | undefined; seen: HelperSeen | undefined },
): Promise<{ messages: DriverMessage[]; stored?: (() => void) | undefined }> {
  const rows: SessionMessage[] = [...inline];
  let stored: (() => void) | undefined;
  const { listSubagents, getSubagentMessages, helperRows } = o.fns;
  const where = o.dir === undefined ? undefined : { dir: o.dir };
  if (helperRows && agents) {
    const read = await helperRows(providerSessionId, { ...where, seen: o.seen, max: AGENT_ACTIVITY.historyMaxSubagents }).catch(() => undefined);
    for (const row of read?.rows ?? []) rows.push(row);
    stored = read?.stored;
  } else if (listSubagents && getSubagentMessages && agents) {
    const ids = (await listSubagents(providerSessionId, where).catch(() => [] as string[])).slice(-AGENT_ACTIVITY.historyMaxSubagents);
    for (const id of ids) rows.push(...await getSubagentMessages(providerSessionId, id, where).catch(() => [] as SessionMessage[]));
  }
  return { messages: subagentRowsToMessages(rows, sessionId, o.now), stored };
}
