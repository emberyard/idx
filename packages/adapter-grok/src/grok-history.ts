import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { withoutHiddenContext } from '@idx/protocol/cli-markup'
import { CHAT_SYNC } from '@idx/protocol/config'
import type { DriverMessage, Part } from '@idx/protocol/driver'
import { grokDisplayName } from './grok-map.js'

/**
 * IDX-488: read back what a terminal `grok --resume` wrote to a chat, from Grok's own session store.
 *
 * Grok 1.0.67 (real capture, 24 Oct 2026, see docs/adapters/grok.md): `<grok home>/sessions/<url-encoded cwd>/<session id>/chat_history.jsonl`,
 * one JSON object per line, appended in order (`summary.json` says `chat_format_version: 1`). Line `type`s:
 * - `system` (base prompt), `reasoning` (encrypted, empty summary), `backend_tool_call`: not conversation.
 * - `user`: a real prompt has `prompt_index` and text `<user_query>…</user_query>`; context the CLI adds (`<user_info>`, system
 *   reminders: `synthetic_reason`) has no `prompt_index`.
 * - `assistant`: `content` text and/or `tool_calls[{id,name,arguments(JSON string)}]`.
 * - `tool_result`: `{tool_call_id, content}`.
 * Records carry no id of their own: IDX uses the line number plus a short hash of the line.
 */
export type GrokRecord =
  | { id: string; type: 'user'; content: string }
  | { id: string; type: 'assistant'; content: string; toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> }
  | { id: string; type: 'tool'; content: string; callId: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const QUERY = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((p) => (isObj(p) && typeof p.text === 'string' ? p.text : '')).join('')
}

/** The conversation in file order: prompts, replies, tool steps, tool results. Unparseable lines are skipped. */
export function parseGrokHistory(text: string): GrokRecord[] {
  const out: GrokRecord[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim()) continue
    let r: unknown
    try { r = JSON.parse(line) } catch { continue }
    if (!isObj(r)) continue
    const id = `${i}:${createHash('sha1').update(line).digest('hex').slice(0, 8)}`
    if (r.type === 'user') {
      if (typeof r.prompt_index !== 'number' || r.synthetic_reason !== undefined) continue
      const raw = textOf(r.content)
      const m = QUERY.exec(raw)
      const t = withoutHiddenContext((m ? m[1]! : raw).trim()).trim()
      if (t) out.push({ id, type: 'user', content: t })
    } else if (r.type === 'assistant') {
      const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = []
      for (const tc of Array.isArray(r.tool_calls) ? r.tool_calls : []) {
        if (!isObj(tc) || typeof tc.id !== 'string' || typeof tc.name !== 'string') continue
        let args: Record<string, unknown> = {}
        try { const a: unknown = JSON.parse(typeof tc.arguments === 'string' ? tc.arguments : '{}'); if (isObj(a)) args = a } catch { /* keep {} */ }
        toolCalls.push({ id: tc.id, name: tc.name, args })
      }
      const content = textOf(r.content)
      if (content.trim() || toolCalls.length > 0) out.push({ id, type: 'assistant', content, toolCalls })
    } else if (r.type === 'tool_result' && typeof r.tool_call_id === 'string') {
      out.push({ id, type: 'tool', content: textOf(r.content), callId: r.tool_call_id })
    }
  }
  return out
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

/** A stored tool call as the chat's tool step (the names and fields the UI already has icons and summaries for). */
export function grokToolStep(name: string, args: Record<string, unknown>): { name: string; input: Record<string, unknown> } {
  const shown = grokDisplayName(name)
  const input: Record<string, unknown> = {}
  switch (shown) {
    case 'Bash': input.command = str(args.command) ?? name; if (str(args.description)) input.title = args.description; break
    case 'Read': { const p = str(args.target_file) ?? str(args.file_path); if (p) input.file_path = p; break }
    case 'LS': { const p = str(args.target_directory); if (p) input.path = p; break }
    case 'Grep': case 'Glob': input.pattern = str(args.pattern) ?? ''; if (str(args.path)) input.path = args.path; break
    case 'Edit': input.file_path = str(args.file_path) ?? ''; input.old_string = str(args.old_string) ?? ''; input.new_string = str(args.new_string) ?? ''; break
    case 'Write': input.file_path = str(args.file_path) ?? ''; input.content = str(args.content) ?? ''; break
    case 'WebFetch': input.url = str(args.url) ?? ''; break
    case 'TodoWrite': if (Array.isArray(args.todos)) input.todos = args.todos; break
    default: Object.assign(input, args)
  }
  if (input.title === undefined) input.title = name
  return { name: shown, input }
}

/** Store ids of read-back Grok rows: never collide with the ACP driver's own. */
export const grokFileMessageId = (recordId: string): string => `grok-file:${recordId}`

/** Conversation records → chat rows (user text, assistant text and tool steps, tool results). */
export function grokRecordsToMessages(records: readonly GrokRecord[], sessionId: string, ts: number): DriverMessage[] {
  const out: DriverMessage[] = []
  for (const r of records) {
    if (r.type === 'user') {
      out.push({ id: grokFileMessageId(r.id), sessionId, role: 'user', ts, parts: [{ type: 'text', text: r.content }] })
    } else if (r.type === 'assistant') {
      const parts: Part[] = []
      if (r.content.trim()) parts.push({ type: 'text', text: r.content })
      for (const t of r.toolCalls) { const s = grokToolStep(t.name, t.args); parts.push({ type: 'tool_use', id: t.id, name: s.name, input: s.input }) }
      out.push({ id: grokFileMessageId(r.id), sessionId, role: 'assistant', ts, parts })
    } else {
      out.push({ id: `tool:${r.callId}`, sessionId, role: 'tool', ts, parts: [{ type: 'tool_result', id: r.callId, output: r.content, isError: false }] })
    }
  }
  return out
}

/** Same shape as the Gemini adapter's `StoreMark` (the host keeps one mark per chat). */
export interface GrokMark { lastModified: number; fileSize: number; leaf: string | null; rows?: number | undefined; ids?: string[] | undefined }
export const GROK_MARK_IDS_MAX = 400

export interface GrokSnapshot { mark: GrokMark; records: GrokRecord[] }

/** Reads the conversation now. `known` unchanged on disk (mtime + size) → returned as-is with no records. */
export async function readGrokSnapshot(file: string, known?: GrokMark): Promise<GrokSnapshot | undefined> {
  let st
  try { st = await stat(file) } catch { return undefined }
  if (known && known.lastModified === st.mtimeMs && known.fileSize === st.size) return { mark: known, records: [] }
  const records = parseGrokHistory(await readFile(file, 'utf8'))
  const ids = records.map((r) => r.id)
  return { mark: { lastModified: st.mtimeMs, fileSize: st.size, leaf: ids.at(-1) ?? null, rows: ids.length, ids: ids.slice(-GROK_MARK_IDS_MAX) }, records }
}

/**
 * Which records are new since `known`: everything after the newest record the mark knew (`fork` when the mark's newest is
 * gone: the terminal rewound or the file was rewritten). Without a mark: align by user turns, the `userTurnsShown` IDX already shows.
 */
export function newGrokRecords(records: readonly GrokRecord[], known: GrokMark | undefined, userTurnsShown: number): { fresh: GrokRecord[]; fork: boolean } {
  if (known?.ids && known.ids.length > 0) {
    const knownIds = new Set(known.ids)
    let last = -1
    records.forEach((r, i) => { if (knownIds.has(r.id)) last = i })
    const fork = known.leaf !== null && !records.some((r) => r.id === known.leaf)
    return { fresh: records.slice(last + 1).filter((r) => !knownIds.has(r.id)), fork }
  }
  let users = 0
  for (let i = 0; i < records.length; i++) {
    if (records[i]!.type !== 'user') continue
    users++
    if (users > userTurnsShown) return { fresh: records.slice(i), fork: false }
  }
  return { fresh: [], fork: false }
}

const names = async (dir: string): Promise<string[]> => { try { return await readdir(dir) } catch { return [] } }

const pidAlive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM' }
}

/**
 * IDX-650: whether an interactive Grok (a terminal `grok` / `grok --resume`) holds `sessionId` now. Grok 1.0.70 (real file,
 * 27 Oct 2026): `<grok home>/active_sessions.json` = `[{session_id, pid, pid_start, cwd, opened_at}]` for interactive sessions
 * only; IDX's own `grok agent --no-leader stdio` processes are never listed. No file, an unreadable one, or a dead pid = no.
 */
export async function grokTerminalHolds(o: { home: string; sessionId: string; alive?: (pid: number) => boolean }): Promise<boolean> {
  let list: unknown
  try { list = JSON.parse(await readFile(join(o.home, CHAT_SYNC.grok.activeSessionsFile), 'utf8')) } catch { return false }
  if (!Array.isArray(list)) return false
  const alive = o.alive ?? pidAlive
  return list.some((e) => isObj(e) && e.session_id === o.sessionId && typeof e.pid === 'number' && alive(e.pid))
}

/**
 * The `chat_history.jsonl` of `sessionId`: the folder named for the chat's cwd first (as typed, then symlinks resolved: the CLI
 * keys by the OS-reported cwd), else any cwd folder that holds that id.
 */
export async function findGrokSessionFile(o: { home: string; cwd: string; sessionId: string }): Promise<string | undefined> {
  const g = CHAT_SYNC.grok
  const root = join(o.home, g.sessionsDir)
  const cwds = [...new Set([resolve(o.cwd), await realpath(o.cwd).catch(() => resolve(o.cwd))])]
  const dirs = cwds.map((c) => encodeURIComponent(c))
  for (const d of [...dirs, ...(await names(root)).filter((n) => !dirs.includes(n))]) {
    if ((await names(join(root, d))).includes(o.sessionId)) {
      const file = join(root, d, o.sessionId, g.historyFile)
      try { await stat(file); return file } catch { continue }
    }
  }
  return undefined
}
