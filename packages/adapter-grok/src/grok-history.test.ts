import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findGrokSessionFile, grokRecordsToMessages, grokTerminalHolds, newGrokRecords, parseGrokHistory, readGrokSnapshot } from './grok-history.js'

/** IDX-488: grok 1.0.67 `chat_history.jsonl` from a real headless session ("read a.txt"), scrubbed. */
const REAL = readFileSync(new URL('./fixtures/grok-1.0.67-chat-history.jsonl', import.meta.url), 'utf8')
const SID = '01a16b85-e9e3-7693-8218-f89475d1683f'
let dir: string | undefined
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined })

describe('IDX-488: Grok chat_history.jsonl read-back', () => {
  it('real file: only the prompt, the tool step, its result and the reply are conversation', () => {
    const r = parseGrokHistory(REAL)
    expect(r.map((x) => x.type)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(r[0]).toMatchObject({ content: 'Read the file a.txt and reply with its content only.' }) // <user_query> wrapper stripped
    expect(r[1]).toMatchObject({ toolCalls: [{ name: 'read_file', args: { target_file: expect.stringContaining('a.txt') } }] })
    expect(r[3]).toMatchObject({ content: 'hello' })
  })

  it('rows: user text, Read step under the chat tool name, tool result, reply', () => {
    const rows = grokRecordsToMessages(parseGrokHistory(REAL), 's1', 5)
    expect(rows.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(rows[1]!.parts[0]).toMatchObject({ type: 'tool_use', name: 'Read', input: { file_path: expect.stringContaining('a.txt') } })
    expect(rows[2]!.parts[0]).toMatchObject({ type: 'tool_result', output: expect.stringContaining('hello') })
    expect(rows[3]!.parts).toEqual([{ type: 'text', text: 'hello' }])
    expect(rows[0]!.id.startsWith('grok-file:')).toBe(true)
  })

  it('context lines (no prompt_index, synthetic reminders), reasoning and bad lines are skipped; a shell step reads as Bash', () => {
    const j = (o: unknown) => JSON.stringify(o)
    const text = [
      j({ type: 'system', content: 'x' }),
      j({ type: 'user', content: [{ type: 'text', text: '<user_info>os</user_info>' }] }),
      j({ type: 'user', content: [{ type: 'text', text: 'reminder' }], synthetic_reason: 'system_reminder' }),
      'not json',
      j({ type: 'user', content: [{ type: 'text', text: '<user_query>\nls\n</user_query>' }], prompt_index: 0 }),
      j({ type: 'reasoning', id: 'rs', summary: [], encrypted_content: 'zz', status: 'completed' }),
      j({ type: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'run_terminal_command', arguments: '{"command":"ls","description":"List"}' }] }),
      j({ type: 'tool_result', tool_call_id: 'c1', content: 'a.txt' }),
    ].join('\n')
    const r = parseGrokHistory(text)
    expect(r).toHaveLength(3)
    expect(grokRecordsToMessages(r, 's', 1)[1]!.parts[0]).toMatchObject({ name: 'Bash', input: { command: 'ls', title: 'List' } })
  })

  it('new records: after the newest known id; a vanished newest id is a fork; no mark aligns by user turns', async () => {
    const all = parseGrokHistory(REAL + JSON.stringify({ type: 'user', content: [{ type: 'text', text: '<user_query>\nmore\n</user_query>' }], prompt_index: 1 }) + '\n')
    const known = { lastModified: 1, fileSize: 1, leaf: all[3]!.id, rows: 4, ids: all.slice(0, 4).map((r) => r.id) }
    expect(newGrokRecords(all, known, 1)).toMatchObject({ fresh: [{ content: 'more' }], fork: false })
    expect(newGrokRecords(all.slice(0, 3), { ...known, leaf: 'gone' }, 1).fork).toBe(true)
    expect(newGrokRecords(all, undefined, 1).fresh.map((r) => r.type)).toEqual(['user'])
    expect(newGrokRecords(all, undefined, 2).fresh).toEqual([])
  })

  it('finds the file by the url-encoded cwd folder, else by session id in any folder; snapshot skips an unchanged file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-488-'))
    const cwd = join(dir, 'proj dir')
    mkdirSync(cwd)
    const sess = join(dir, 'sessions', encodeURIComponent(cwd), SID)
    mkdirSync(sess, { recursive: true })
    writeFileSync(join(sess, 'chat_history.jsonl'), REAL)
    expect(await findGrokSessionFile({ home: dir, cwd, sessionId: SID })).toBe(join(sess, 'chat_history.jsonl'))
    expect(await findGrokSessionFile({ home: dir, cwd: '/somewhere/else', sessionId: SID })).toBe(join(sess, 'chat_history.jsonl'))
    expect(await findGrokSessionFile({ home: dir, cwd, sessionId: 'nope' })).toBeUndefined()
    const snap = await readGrokSnapshot(join(sess, 'chat_history.jsonl'))
    expect(snap?.records).toHaveLength(4)
    expect((await readGrokSnapshot(join(sess, 'chat_history.jsonl'), snap!.mark))?.records).toEqual([])
  })

  it('an empty preferred folder does not hide the history in another folder', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-488-'))
    const cwd = join(dir, 'proj')
    mkdirSync(cwd)
    mkdirSync(join(dir, 'sessions', encodeURIComponent(cwd), SID), { recursive: true })
    const other = join(dir, 'sessions', encodeURIComponent('/other'), SID)
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'chat_history.jsonl'), REAL)
    expect(await findGrokSessionFile({ home: dir, cwd, sessionId: SID })).toBe(join(other, 'chat_history.jsonl'))
  })
})

/** IDX-650: Grok 1.0.70 `active_sessions.json` (real shape, 27 Oct 2026): interactive sessions only, never `agent stdio`. */
describe('grokTerminalHolds', () => {
  const entry = (session_id: string, pid: number) => ({ session_id, pid, pid_start: 1792815549718037, cwd: '/x', opened_at: '2026-10-24T04:19:11.530321Z' })
  it('true only for a listed session whose pid is alive', async () => {
    dir = mkdtempSync(join(tmpdir(), 'grok-active-'))
    writeFileSync(join(dir, 'active_sessions.json'), JSON.stringify([entry('other', 1), entry(SID, 4242)]))
    expect(await grokTerminalHolds({ home: dir, sessionId: SID, alive: (p) => p === 4242 })).toBe(true)
    expect(await grokTerminalHolds({ home: dir, sessionId: SID, alive: () => false })).toBe(false) // a stale entry (dead pid)
    expect(await grokTerminalHolds({ home: dir, sessionId: 'nope', alive: () => true })).toBe(false)
  })
  it('no file, a broken file or another shape: false', async () => {
    dir = mkdtempSync(join(tmpdir(), 'grok-active-'))
    expect(await grokTerminalHolds({ home: dir, sessionId: SID })).toBe(false)
    writeFileSync(join(dir, 'active_sessions.json'), '{not json')
    expect(await grokTerminalHolds({ home: dir, sessionId: SID })).toBe(false)
    writeFileSync(join(dir, 'active_sessions.json'), JSON.stringify({ sessions: [entry(SID, process.pid)] }))
    expect(await grokTerminalHolds({ home: dir, sessionId: SID })).toBe(false)
  })
})
