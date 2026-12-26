import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { CHAT_SYNC } from '@idx/protocol/config'
import { isSafeId, isSafeSegment, joinInside } from '@idx/protocol/safe-path'
import { classifyUserText, withoutHiddenContext } from '@idx/protocol/cli-markup'
import type { DriverMessage, Part } from '@idx/protocol/driver'

/**
 * IDX-77: read back what a terminal `gemini --resume` wrote to a chat, from the CLI's own store.
 *
 * Gemini CLI 0.63.0 (packages/core, read from the shipped bundle):
 * - home = `$GEMINI_CLI_HOME` or the user's home; global dir `<home>/.gemini`.
 * - Storage.getProjectTempDir() = `<home>/.gemini/tmp/<slug>`; the slug is `projects.json` → projects[path.resolve(cwd)]
 *   (ProjectRegistry), and each slug dir holds a `.project_root` file naming its folder.
 * - ChatRecordingService writes `chats/session-<YYYY-MM-DDTHH-MM>-<first 8 of id>.jsonl` (legacy: `.json`).
 * - JSONL records (loadConversationRecord): a header `{sessionId, projectHash, …}`; message records `{id, type, …}`
 *   (a repeated id replaces the earlier one in place); `{$set: {…}}` metadata, where `$set.messages` replaces the whole
 *   list; `{$rewindTo: id}` drops that message and everything after it (unknown id: drops all).
 * - IDX-107, Gemini CLI 0.64.0 (createJsonlRecordAccumulator, google-gemini/gemini-cli#29568): history rewrites
 *   (compression, setHistory, rollbacks) are no longer a `$set.messages` checkpoint but `{$patch: {id?, content?,
 *   toolCalls?, updates?, removeIds?, orderIds?}}`, applied in that order: content / tool `result` patches on known
 *   ids, removals, then `orderIds` moves those ids (in that order) after every id it does not name.
 */
export interface GeminiToolCallRecord {
  id: string
  name: string
  displayName?: string | undefined
  args?: unknown
  result?: unknown
  resultDisplay?: unknown
  status?: string | undefined
}
export interface GeminiRecord {
  id: string
  type: string
  timestamp?: string | undefined
  content?: unknown
  thoughts?: Array<{ subject?: string; description?: string }> | undefined
  toolCalls?: GeminiToolCallRecord[] | undefined
}
export interface GeminiConversation { sessionId: string | undefined; records: GeminiRecord[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isRecord = (v: unknown): v is GeminiRecord => isObj(v) && typeof v.id === 'string' && typeof v.type === 'string' && !('$patch' in v)

/** One message patch (0.64.0 applySinglePatch): new `content`, and new `result`s for tool calls the record already has. */
function patchMessage(map: Map<string, GeminiRecord>, p: Record<string, unknown>): void {
  if (typeof p.id !== 'string') return
  const existing = map.get(p.id)
  if (!existing) return
  const next: GeminiRecord = { ...existing }
  if ('content' in p && p.content !== undefined) next.content = p.content
  if (Array.isArray(p.toolCalls) && existing.type === 'gemini' && existing.toolCalls) {
    next.toolCalls = existing.toolCalls.map((tc) => {
      const tp = (p.toolCalls as unknown[]).find((x): x is Record<string, unknown> => isObj(x) && x.id === tc.id)
      return tp && 'result' in tp ? { ...tc, result: tp.result } : tc
    })
  }
  map.set(p.id, next) // same key: keeps its position
}

/** A `$patch` record, in the CLI's order: the top-level patch, `updates`, `removeIds`, then `orderIds`. */
function applyPatch(map: Map<string, GeminiRecord>, patch: Record<string, unknown>): void {
  patchMessage(map, patch)
  if (Array.isArray(patch.updates)) for (const u of patch.updates) if (isObj(u)) patchMessage(map, u)
  if (Array.isArray(patch.removeIds)) for (const id of patch.removeIds) if (typeof id === 'string') map.delete(id)
  if (Array.isArray(patch.orderIds)) {
    const ordered: Array<[string, GeminiRecord]> = []
    for (const id of patch.orderIds) {
      const m = typeof id === 'string' ? map.get(id) : undefined
      if (m && !ordered.some(([k]) => k === id)) ordered.push([id as string, m])
    }
    const named = new Set(ordered.map(([k]) => k))
    const rest = [...map].filter(([k]) => !named.has(k))
    map.clear()
    for (const [k, v] of [...rest, ...ordered]) map.set(k, v)
  }
}

/** The conversation as the CLI itself would load it on `--resume` (same record rules, in file order). */
export function parseGeminiConversation(text: string): GeminiConversation {
  const trimmed = text.trimStart()
  // Legacy single-JSON session file (`session-….json`, often pretty-printed): { sessionId, messages: [...] }.
  if (trimmed.startsWith('{')) {
    try {
      const j: unknown = JSON.parse(trimmed)
      if (isObj(j) && Array.isArray(j.messages)) {
        return { sessionId: typeof j.sessionId === 'string' ? j.sessionId : undefined, records: j.messages.filter(isRecord) }
      }
    } catch { /* fall through to JSONL */ }
  }
  let sessionId: string | undefined
  const map = new Map<string, GeminiRecord>()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let r: unknown
    try { r = JSON.parse(line) } catch { continue }
    if (!isObj(r)) continue
    if (typeof r.$rewindTo === 'string') {
      let found = false
      for (const id of [...map.keys()]) { if (id === r.$rewindTo) found = true; if (found) map.delete(id) }
      if (!found) map.clear()
    } else if (isObj(r.$patch)) {
      applyPatch(map, r.$patch)
    } else if (isRecord(r)) {
      map.set(r.id, r)
    } else if (isObj(r.$set)) {
      if (Array.isArray(r.$set.messages)) {
        map.clear()
        for (const m of r.$set.messages) if (isRecord(m)) map.set(m.id, m)
      }
      if (typeof r.$set.sessionId === 'string') sessionId = r.$set.sessionId
    } else if (typeof r.sessionId === 'string') {
      sessionId = r.sessionId
      if (Array.isArray(r.messages)) for (const m of r.messages) if (isRecord(m)) map.set(m.id, m)
    }
  }
  return { sessionId, records: [...map.values()] }
}

/**
 * IDX-180: the CLI's own session summary (0.64 SessionSummaryService: one sentence, written by the CLI as `{"$set":{"summary":…}}`;
 * the legacy single-JSON file carries a top-level `summary`). Last one wins; undefined when the CLI has not written one.
 * Reading it costs nothing: it is generated by the CLI itself, never by IDX.
 */
export function geminiSummaryOf(text: string): string | undefined {
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{') && !trimmed.includes('\n{')) {
    try {
      const j: unknown = JSON.parse(trimmed)
      if (isObj(j) && Array.isArray(j.messages)) return typeof j.summary === 'string' && j.summary.trim() ? j.summary.trim() : undefined
    } catch { /* JSONL */ }
  }
  let summary: string | undefined
  for (const line of text.split('\n')) {
    if (!line.includes('"summary"')) continue
    try {
      const r: unknown = JSON.parse(line)
      const v = isObj(r) ? (isObj(r.$set) ? r.$set.summary : r.summary) : undefined
      if (typeof v === 'string' && v.trim()) summary = v.trim()
    } catch { /* partial line */ }
  }
  return summary
}

export async function readGeminiSummary(file: string): Promise<string | undefined> {
  try { return geminiSummaryOf(await readFile(file, 'utf8')) } catch { return undefined }
}

/** Plain text of a record's `content` (a string, or Part[] where `thought: true` parts are thinking, not reply). */
function contentText(content: unknown, thought: boolean): string {
  // IDX-1825: the CLI's "binary content omitted" stand-in for an old picture is not text anyone wrote.
  const strip = (t: string): string => t.split(CHAT_SYNC.gemini.omittedPlaceholder).join('')
  if (typeof content === 'string') return thought ? '' : strip(content)
  if (!Array.isArray(content)) return ''
  return content.map((p) => (isObj(p) && typeof p.text === 'string' && (p.thought === true) === thought ? strip(p.text) : '')).join('')
}

/** The person's part of a user record: the hidden block IDX put ahead of it is not theirs. */
const userText = (content: unknown): string => withoutHiddenContext(contentText(content, false))

const isIgnoredUser = (text: string): boolean => {
  const t = text.trim()
  return t.length === 0 || CHAT_SYNC.gemini.ignoredUserPrefixes.some((p) => t.startsWith(p))
}

/** Records a `--resume` would replay as conversation (the CLI's isResumableMessageRecord). */
export function isConversationRecord(r: GeminiRecord): boolean {
  if (r.type === 'user') return !isIgnoredUser(userText(r.content))
  if (r.type === 'gemini') return contentText(r.content, false).trim().length > 0 || (r.toolCalls?.length ?? 0) > 0 || (r.thoughts?.length ?? 0) > 0
  return false
}

const toolOutput = (t: GeminiToolCallRecord): string => {
  if (typeof t.resultDisplay === 'string' && t.resultDisplay.trim()) return t.resultDisplay
  const parts = Array.isArray(t.result) ? t.result : []
  for (const p of parts) {
    const out = isObj(p) && isObj(p.functionResponse) && isObj(p.functionResponse.response) ? p.functionResponse.response.output : undefined
    if (typeof out === 'string') return out
  }
  return t.status === 'error' ? 'Failed' : 'Done'
}

/** Store ids of read-back Gemini rows: never collide with the ACP driver's own (`gemini-msg:…`, random user ids). */
export const geminiFileMessageId = (recordId: string): string => `gemini-file:${recordId}`

/** Conversation records → chat rows (user text, assistant thinking/text/tool steps, tool results). */
export function geminiRecordsToMessages(records: readonly GeminiRecord[], sessionId: string, ts: number): DriverMessage[] {
  const out: DriverMessage[] = []
  for (const r of records) {
    if (!isConversationRecord(r)) continue
    if (r.type === 'user') {
      // IDX-357: what IDX sends ahead of the prompt rides inside a system-reminder; a replay shows only the prompt.
      const raw = userText(r.content)
      const cli = raw.includes('<') ? classifyUserText(raw) : null
      out.push({ id: geminiFileMessageId(r.id), sessionId, role: 'user', ts, parts: [{ type: 'text', text: cli?.kind === 'prompt' ? cli.text : raw }] })
      continue
    }
    const parts: Part[] = []
    const thinking = (r.thoughts ?? []).map((t) => [t.subject ? `**${t.subject}**` : '', t.description ?? ''].filter(Boolean).join('\n\n')).filter(Boolean).join('\n\n')
    if (thinking) parts.push({ type: 'thinking', text: thinking })
    const text = contentText(r.content, false)
    if (text.trim()) parts.push({ type: 'text', text })
    for (const t of r.toolCalls ?? []) parts.push({ type: 'tool_use', id: t.id, name: t.displayName ?? t.name, input: t.args ?? {} })
    out.push({ id: geminiFileMessageId(r.id), sessionId, role: 'assistant', ts, parts })
    for (const t of r.toolCalls ?? []) {
      if (t.status === undefined || t.status === 'scheduled' || t.status === 'executing' || t.status === 'awaiting_approval') continue
      out.push({ id: `tool:${t.id}`, sessionId, role: 'tool', ts, parts: [{ type: 'tool_result', id: t.id, output: toolOutput(t), isError: t.status === 'error' || t.status === 'cancelled' }] })
    }
  }
  return out
}

const readJson = async (file: string): Promise<unknown> => { try { return JSON.parse(await readFile(file, 'utf8')) as unknown } catch { return undefined } }

/** `<home>/.gemini/tmp/<slug>` dirs that belong to `cwd`: the registry's slug first, then any whose `.project_root` names it. */
export async function projectTempDirs(home: string, cwd: string): Promise<string[]> {
  const g = CHAT_SYNC.gemini
  const tmp = join(home, g.dir, g.tmpDir)
  // The CLI keys by its process.cwd(), which the OS reports with symlinks resolved; IDX may hold the linked path.
  const wants = [...new Set([resolve(cwd), await realpath(cwd).catch(() => resolve(cwd))])]
  const out: string[] = []
  const reg = await readJson(join(home, g.dir, g.projectsFile))
  for (const want of wants) {
    const slug = isObj(reg) && isObj(reg.projects) ? reg.projects[want] : undefined
    if (isSafeSegment(slug) && !out.includes(join(tmp, slug))) out.push(join(tmp, slug)) // IDX-1366: `..` has no slash
  }
  let entries: string[] = []
  try { entries = await readdir(tmp) } catch { return out }
  for (const e of entries) {
    const dir = join(tmp, e)
    if (out.includes(dir)) continue
    try {
      if (wants.includes((await readFile(join(dir, g.projectRootFile), 'utf8')).trim())) out.push(dir)
    } catch { /* not a project dir */ }
  }
  return out
}

/** The session file of `sessionId` for a chat in `cwd` (newest when the CLI wrote collisions), or undefined. */
export async function findGeminiSessionFile(o: { home: string; cwd: string; sessionId: string }): Promise<string | undefined> {
  const short = o.sessionId.slice(0, 8)
  const g = CHAT_SYNC.gemini
  let best: { file: string; mtime: number } | undefined
  for (const dir of await projectTempDirs(o.home, o.cwd)) {
    const chats = join(dir, g.chatsDir)
    let files: string[] = []
    try { files = await readdir(chats) } catch { continue }
    for (const f of files) {
      if (!f.startsWith(g.filePrefix) || !(f.endsWith(`-${short}.jsonl`) || f.endsWith(`-${short}.json`))) continue
      const file = join(chats, f)
      try {
        const head = (await readFile(file, 'utf8')).slice(0, 4096)
        if (!head.includes(o.sessionId)) continue
        const mtime = (await stat(file)).mtimeMs
        if (!best || mtime > best.mtime) best = { file, mtime }
      } catch { /* vanished */ }
    }
  }
  return best?.file
}

/**
 * Where a provider store stands: `leaf` = newest conversation id; `ids` = the conversation's ids (newest
 * CHAT_SYNC-bounded tail), so a later read can tell new rows from a branch that dropped some.
 */
export interface StoreMark { lastModified: number; fileSize: number; leaf: string | null; rows?: number | undefined; ids?: string[] | undefined }
export const MARK_IDS_MAX = 400

export interface GeminiSnapshot { mark: StoreMark; records: GeminiRecord[] }

/** Reads the conversation now. `known` unchanged on disk (mtime + size) → returned as-is with no records. */
export async function readGeminiSnapshot(file: string, known?: StoreMark): Promise<GeminiSnapshot | undefined> {
  let st
  try { st = await stat(file) } catch { return undefined }
  if (known && known.lastModified === st.mtimeMs && known.fileSize === st.size) return { mark: known, records: [] }
  const conv = parseGeminiConversation(await readFile(file, 'utf8'))
  const records = conv.records.filter(isConversationRecord)
  const ids = records.map((r) => r.id)
  return { mark: { lastModified: st.mtimeMs, fileSize: st.size, leaf: ids.at(-1) ?? null, rows: ids.length, ids: ids.slice(-MARK_IDS_MAX) }, records }
}

/**
 * Which records are new since `known`. With a mark: everything after the newest record the mark knew (`fork` when the
 * mark's newest is gone: the terminal rewound and went on). Without one (a chat from before IDX-77): align by user
 * turns, the `userTurnsShown` IDX already shows.
 */
export function newGeminiRecords(records: readonly GeminiRecord[], known: StoreMark | undefined, userTurnsShown: number): { fresh: GeminiRecord[]; fork: boolean } {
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

/** agy: the encrypted conversation file's size/mtime plus its step count from agy's own metadata cache. */
export async function agyConversationMark(home: string, conversationId: string): Promise<StoreMark | undefined> {
  const a = CHAT_SYNC.agy
  let st
  // IDX-1366: the id becomes a file name; one that is not a plain id never reaches the disk.
  if (isSafeId(conversationId)) {
    for (const d of a.conversationDirs) {
      const file = joinInside(join(home, d), `${conversationId}${a.conversationExt}`)
      if (file === null) continue
      try { st = await stat(file); break } catch { /* next */ }
    }
  }
  const meta = await readJson(join(home, a.metadataFile))
  const conv = isObj(meta) && isObj(meta.conversations) ? meta.conversations[conversationId] : undefined
  const steps = isObj(conv) && isObj(conv.summary) && typeof conv.summary.NumSteps === 'number' ? conv.summary.NumSteps : undefined
  if (!st && steps === undefined) return undefined
  return { lastModified: st?.mtimeMs ?? 0, fileSize: st?.size ?? 0, leaf: steps === undefined ? null : `steps:${steps}`, ...(steps === undefined ? {} : { rows: steps }) }
}
