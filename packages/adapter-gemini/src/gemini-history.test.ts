import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  agyConversationMark, findGeminiSessionFile, geminiRecordsToMessages, isConversationRecord, newGeminiRecords, parseGeminiConversation, readGeminiSnapshot,
} from './gemini-history.js'

const SID = '81daf9f6-c460-4cf5-ae3c-e74112e41015'
const j = (o: unknown) => JSON.stringify(o)
/** The shape gemini 0.63.0 wrote for the 13 Oct report: chat 'hi', then `--resume` ($set messages) and a terminal turn. */
const REAL = [
  j({ sessionId: SID, projectHash: 'abc', startTime: '2026-10-13T02:27:03.370Z', lastUpdated: '2026-10-13T02:27:03.370Z', kind: 'main' }),
  j({ $set: { messages: [{ id: 'ctx', timestamp: 't', type: 'user', content: [{ text: '<session_context>\nThis is the Gemini CLI.' }] }], lastUpdated: 't' } }),
  j({ id: 'u1', timestamp: 't', type: 'user', content: [{ text: 'hi' }] }),
  j({ $set: { lastUpdated: 't' } }),
  j({ id: 'a1', timestamp: 't', type: 'gemini', content: 'Hello! How can I help you today?', thoughts: [{ subject: 'Greeting', description: 'A greeting.' }], model: 'm' }),
  j({ $set: { sessionId: SID } }),
  j({ $set: { messages: [
    { id: 'ctx', timestamp: 't', type: 'user', content: [{ text: '<session_context>\nx' }] },
    { id: 'u1', timestamp: 't', type: 'user', content: [{ text: 'hi' }] },
    { id: 'a1', timestamp: 't', type: 'gemini', content: [{ text: 'thinking', thought: true }, { text: 'Hello! How can I help you today?' }] },
  ] } }),
  j({ id: 'u2', timestamp: 't', type: 'user', content: [{ text: 'what can you do?' }] }),
  j({ id: 'a2', timestamp: 't', type: 'gemini', content: 'I can read and edit code.', thoughts: [], toolCalls: [
    { id: 'tc1', name: 'read_file', displayName: 'ReadFile', args: { path: 'a.ts' }, status: 'success', resultDisplay: 'ok' },
  ] }),
].join('\n')

describe('ticket 154: thinking in history is paragraph-separated markdown', () => {
  it('a subject heading and its description are separate paragraphs, and so are the thoughts', () => {
    const recs = [
      j({ sessionId: SID, projectHash: 'abc', startTime: 't', lastUpdated: 't', kind: 'main' }),
      j({ id: 'u1', timestamp: 't', type: 'user', content: [{ text: 'hi' }] }),
      j({ id: 'a1', timestamp: 't', type: 'gemini', content: 'Hello', thoughts: [
        { subject: 'Reviewing the CV', description: 'General summary.' }, { subject: 'Assessing Core Competencies', description: 'Skills next.' },
      ] }),
    ].join('\n')
    const msgs = geminiRecordsToMessages(parseGeminiConversation(recs).records, 's1', 5)
    const thinking = msgs.flatMap((m) => m.parts).find((p) => p.type === 'thinking')
    expect(thinking).toMatchObject({ text: '**Reviewing the CV**\n\nGeneral summary.\n\n**Assessing Core Competencies**\n\nSkills next.' })
  })
})

const dirs: string[] = []
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx77-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('parseGeminiConversation (gemini 0.63.0 record rules)', () => {
  it('reads the real 13-Oct shape: $set.messages replaces, later records append', () => {
    const c = parseGeminiConversation(REAL)
    expect(c.sessionId).toBe(SID)
    expect(c.records.map((r) => r.id)).toEqual(['ctx', 'u1', 'a1', 'u2', 'a2'])
  })

  it('a repeated id updates in place; $rewindTo drops that message and everything after', () => {
    const text = [
      j({ sessionId: SID, projectHash: 'p' }),
      j({ id: 'u1', type: 'user', content: 'one' }),
      j({ id: 'a1', type: 'gemini', content: 'first' }),
      j({ id: 'a1', type: 'gemini', content: 'first, edited' }),
      j({ id: 'u2', type: 'user', content: 'two' }),
      j({ $rewindTo: 'u2' }),
      j({ id: 'u3', type: 'user', content: 'three' }),
      'not json',
    ].join('\n')
    const c = parseGeminiConversation(text)
    expect(c.records.map((r) => r.id)).toEqual(['u1', 'a1', 'u3'])
    expect(c.records[1]!.content).toBe('first, edited')
  })

  it('an unknown $rewindTo id clears everything (as the CLI does)', () => {
    const c = parseGeminiConversation([j({ sessionId: SID, projectHash: 'p' }), j({ id: 'u1', type: 'user', content: 'x' }), j({ $rewindTo: 'nope' })].join('\n'))
    expect(c.records).toEqual([])
  })
})

/**
 * IDX-107: what the REAL gemini 0.64.0 wrote (live run, model calls served by a local fake) when it compressed the
 * history: the kept turns re-recorded under new ids, then `$patch.removeIds` for the old ones (0.63 wrote `$set.messages`).
 * Text shortened; ids, record order and shapes as written.
 */
const COMPRESSED_064 = [
  j({ sessionId: SID, projectHash: 'abc', startTime: 't', lastUpdated: 't', kind: 'main' }),
  j({ id: 'ctx', timestamp: 't', type: 'user', content: [{ text: '<session_context>\nThis is the Gemini CLI.' }] }),
  j({ $set: { lastUpdated: 't' } }),
  j({ id: 'u1', timestamp: 't', type: 'user', content: [{ text: 'first question' }] }),
  j({ id: 'a1', timestamp: 't', type: 'gemini', content: 'Hello 1', thoughts: [] }),
  j({ id: 'u2', timestamp: 't', type: 'user', content: [{ text: 'second question' }] }),
  j({ id: 'a2', timestamp: 't', type: 'gemini', content: 'Hello 2', thoughts: [] }),
  j({ id: 'u3', timestamp: 't', type: 'user', content: [{ text: 'BIGCTX please' }] }),
  j({ id: 'a3', timestamp: 't', type: 'gemini', content: 'Hello 3', thoughts: [] }),
  j({ $set: { sessionId: SID } }),
  j({ id: 's1', timestamp: 't', type: 'user', content: [{ text: 'state snapshot' }] }),
  j({ id: 's2', timestamp: 't', type: 'gemini', content: [{ text: 'Got it. Thanks for the additional context!' }] }),
  j({ id: 'k2', timestamp: 't', type: 'user', content: [{ text: 'second question' }] }),
  j({ id: 'k3', timestamp: 't', type: 'gemini', content: [{ text: 'Hello 2' }] }),
  j({ id: 'k4', timestamp: 't', type: 'user', content: [{ text: 'BIGCTX please' }] }),
  j({ id: 'k5', timestamp: 't', type: 'gemini', content: [{ text: 'Hello 3' }] }),
  j({ $patch: { removeIds: ['u1', 'a1', 'u2', 'a2', 'u3', 'a3'] } }),
  j({ $set: { lastUpdated: 't' } }),
  j({ id: 'u4', timestamp: 't', type: 'user', content: [{ text: 'after compress' }] }),
  j({ id: 'a4', timestamp: 't', type: 'gemini', content: 'Hello 4', thoughts: [] }),
].join('\n')

describe('parseGeminiConversation (gemini 0.64.0 $patch records, IDX-107)', () => {
  it('reads the real compressed session as the CLI does: removed turns gone, no duplicates', () => {
    const c = parseGeminiConversation(COMPRESSED_064)
    expect(c.sessionId).toBe(SID)
    // Same list the CLI replayed on session/load in the live run.
    expect(c.records.map((r) => r.id)).toEqual(['ctx', 's1', 's2', 'k2', 'k3', 'k4', 'k5', 'u4', 'a4'])
  })

  it('a reader that knew the pre-compression turns sees a fork, not duplicated turns', () => {
    const before = parseGeminiConversation(COMPRESSED_064.split('\n').slice(0, 9).join('\n')).records.filter(isConversationRecord)
    const ids = before.map((r) => r.id)
    const after = parseGeminiConversation(COMPRESSED_064).records.filter(isConversationRecord)
    const r = newGeminiRecords(after, { lastModified: 1, fileSize: 1, leaf: ids.at(-1)!, ids }, 0)
    expect(r.fork).toBe(true)
    expect(r.fresh.filter((x) => x.type === 'user').map((x) => x.content)).not.toContainEqual([{ text: 'first question' }])
  })

  it('updates: new content and tool results on known ids; unknown ids are ignored; positions kept', () => {
    const c = parseGeminiConversation([
      j({ id: 'u1', type: 'user', content: [{ text: '' }] }),
      j({ id: 'a1', type: 'gemini', content: 'x', toolCalls: [{ id: 't1', name: 'read_file', status: 'success' }, { id: 't2', name: 'grep', status: 'success' }] }),
      j({ $patch: { updates: [
        { id: 'u1', content: [{ text: 'Please continue.' }] },
        { id: 'a1', toolCalls: [{ id: 't2', result: [{ functionResponse: { response: { output: 'found 3' } } }] }] },
        { id: 'nope', content: 'ignored' },
      ] } }),
      j({ $patch: { id: 'a1', content: 'y' } }),
    ].join('\n'))
    expect(c.records.map((r) => r.id)).toEqual(['u1', 'a1'])
    expect(c.records[0]!.content).toEqual([{ text: 'Please continue.' }])
    expect(c.records[1]!.content).toBe('y')
    expect(c.records[1]!.toolCalls?.map((t) => t.result)).toEqual([undefined, [{ functionResponse: { response: { output: 'found 3' } } }]])
    const tool = geminiRecordsToMessages(c.records, 's', 0).find((m) => m.role === 'tool' && m.id === 'tool:t2')
    expect(tool?.parts[0]).toMatchObject({ output: 'found 3' })
  })

  it('orderIds: named ids move to the end in that order, the rest keep theirs (CLI semantics)', () => {
    const c = parseGeminiConversation([
      j({ id: 'a', type: 'user', content: 'a' }), j({ id: 'b', type: 'gemini', content: 'b' }),
      j({ id: 'c', type: 'user', content: 'c' }), j({ id: 'd', type: 'gemini', content: 'd' }),
      j({ $patch: { removeIds: ['b'], orderIds: ['d', 'c', 'zzz', 'd'] } }),
    ].join('\n'))
    expect(c.records.map((r) => r.id)).toEqual(['a', 'd', 'c'])
  })

  it('a $patch line is never taken for a message, even with id and type keys', () => {
    const c = parseGeminiConversation([j({ id: 'a', type: 'user', content: 'a' }), j({ id: 'x', type: 'user', $patch: { removeIds: ['a'] } })].join('\n'))
    expect(c.records).toEqual([])
  })
})

describe('geminiRecordsToMessages', () => {
  it('maps conversation records to chat rows and skips the CLI-internal ones', () => {
    const msgs = geminiRecordsToMessages(parseGeminiConversation(REAL).records, 's1', 5)
    expect(msgs.map((m) => [m.role, m.id])).toEqual([
      ['user', 'gemini-file:u1'], ['assistant', 'gemini-file:a1'], ['user', 'gemini-file:u2'], ['assistant', 'gemini-file:a2'], ['tool', 'tool:tc1'],
    ])
    expect(msgs[1]!.parts).toEqual([{ type: 'text', text: 'Hello! How can I help you today?' }])
    expect(msgs[3]!.parts).toEqual([{ type: 'text', text: 'I can read and edit code.' }, { type: 'tool_use', id: 'tc1', name: 'ReadFile', input: { path: 'a.ts' } }])
    expect(msgs[4]!.parts).toEqual([{ type: 'tool_result', id: 'tc1', output: 'ok', isError: false }])
  })
})

describe('newGeminiRecords', () => {
  const recs = parseGeminiConversation(REAL).records.filter((r) => r.id !== 'ctx')
  it('with a mark: only what follows the newest known record', () => {
    const r = newGeminiRecords(recs, { lastModified: 1, fileSize: 1, leaf: 'a1', rows: 2, ids: ['u1', 'a1'] }, 99)
    expect(r.fresh.map((x) => x.id)).toEqual(['u2', 'a2'])
    expect(r.fork).toBe(false)
  })
  it('the known newest gone = the terminal rewound and went on (fork)', () => {
    const r = newGeminiRecords(recs.filter((x) => x.id !== 'a2'), { lastModified: 1, fileSize: 1, leaf: 'gone', rows: 3, ids: ['u1', 'a1', 'gone'] }, 0)
    expect(r.fork).toBe(true)
    expect(r.fresh.map((x) => x.id)).toEqual(['u2'])
  })
  it('without a mark (chat from before IDX-77): aligned by the user turns the chat shows', () => {
    expect(newGeminiRecords(recs, undefined, 1).fresh.map((x) => x.id)).toEqual(['u2', 'a2'])
    expect(newGeminiRecords(recs, undefined, 2).fresh).toEqual([])
  })
  it('a new id parked in front of a known id is kept', () => {
    const records = [
      { id: 'u1', type: 'user', content: [{ text: 'hi' }] },
      { id: 'c-new', type: 'gemini', content: 'parked' },
      { id: 'a1', type: 'gemini', content: 'known' },
    ]
    const r = newGeminiRecords(records, { lastModified: 1, fileSize: 1, leaf: 'a1', rows: 2, ids: ['u1', 'a1'] }, 99)
    expect(r.fresh.map((x) => x.id)).toEqual(['c-new'])
    expect(r.fork).toBe(false)
  })
})

describe('findGeminiSessionFile', () => {
  it('finds the chat via projects.json, ignoring other sessions with another id', async () => {
    const home = temp()
    const cwd = '/work/my project'
    mkdirSync(join(home, '.gemini/tmp/my-project/chats'), { recursive: true })
    writeFileSync(join(home, '.gemini/projects.json'), j({ projects: { [cwd]: 'my-project' } }))
    writeFileSync(join(home, '.gemini/tmp/my-project/chats/session-2026-10-13T02-27-81daf9f6.jsonl'), REAL)
    writeFileSync(join(home, '.gemini/tmp/my-project/chats/session-2026-10-13T02-28-11111111.jsonl'), j({ sessionId: '11111111-0000-4000-8000-000000000000', projectHash: 'p' }))
    expect(await findGeminiSessionFile({ home, cwd, sessionId: SID })).toBe(join(home, '.gemini/tmp/my-project/chats/session-2026-10-13T02-27-81daf9f6.jsonl'))
  })
  it('falls back to a .project_root marker, and answers undefined when nothing matches', async () => {
    const home = temp()
    mkdirSync(join(home, '.gemini/tmp/slug-2/chats'), { recursive: true })
    writeFileSync(join(home, '.gemini/tmp/slug-2/.project_root'), '/w/p')
    writeFileSync(join(home, '.gemini/tmp/slug-2/chats/session-x-81daf9f6.jsonl'), REAL)
    expect(await findGeminiSessionFile({ home, cwd: '/w/p', sessionId: SID })).toBe(join(home, '.gemini/tmp/slug-2/chats/session-x-81daf9f6.jsonl'))
    expect(await findGeminiSessionFile({ home, cwd: '/elsewhere', sessionId: SID })).toBeUndefined()
  })
  it('a project slug of .. does not read a chat outside the tmp folder', async () => {
    const home = temp()
    const cwd = '/work/my project'
    mkdirSync(join(home, '.gemini/chats'), { recursive: true })
    writeFileSync(join(home, '.gemini/projects.json'), j({ projects: { [cwd]: '..' } }))
    writeFileSync(join(home, '.gemini/chats/session-2026-10-13T02-27-81daf9f6.jsonl'), REAL)
    expect(await findGeminiSessionFile({ home, cwd, sessionId: SID })).toBeUndefined()
  })
  it('a session id past the first 4096 bytes is not treated as this file', async () => {
    const home = temp()
    const cwd = '/work/my project'
    mkdirSync(join(home, '.gemini/tmp/my-project/chats'), { recursive: true })
    writeFileSync(join(home, '.gemini/projects.json'), j({ projects: { [cwd]: 'my-project' } }))
    const file = join(home, '.gemini/tmp/my-project/chats/session-2026-10-13T02-27-81daf9f6.jsonl')
    writeFileSync(file, `${'x'.repeat(5000)}\n${j({ sessionId: SID })}`)
    expect(await findGeminiSessionFile({ home, cwd, sessionId: SID })).toBeUndefined()
  })
  it('readGeminiSnapshot: mark of the conversation; unchanged file returns the same mark', async () => {
    const home = temp()
    const f = join(home, 's.jsonl')
    writeFileSync(f, REAL)
    const a = await readGeminiSnapshot(f)
    expect(a?.mark.leaf).toBe('a2')
    expect(a?.mark.ids).toEqual(['u1', 'a1', 'u2', 'a2'])
    const b = await readGeminiSnapshot(f, a!.mark)
    expect(b?.mark).toBe(a!.mark)
    expect(b?.records).toEqual([])
  })
})

describe('agyConversationMark', () => {
  it('uses the encrypted file size/mtime plus NumSteps from agy metadata', async () => {
    const home = temp()
    const id = '17dbd786-3f2f-4c9f-94e0-be359ae5f7ad'
    mkdirSync(join(home, '.gemini/antigravity/conversations'), { recursive: true })
    mkdirSync(join(home, '.gemini/antigravity-cli/cache'), { recursive: true })
    writeFileSync(join(home, '.gemini/antigravity/conversations', `${id}.pb`), Buffer.alloc(32, 7))
    writeFileSync(join(home, '.gemini/antigravity-cli/cache/conversation_metadata.json'), j({ conversations: { [id]: { summary: { ID: id, NumSteps: 6 } } } }))
    const m = await agyConversationMark(home, id)
    expect(m).toMatchObject({ fileSize: 32, leaf: 'steps:6', rows: 6 })
    expect(await agyConversationMark(home, '00000000-0000-4000-8000-000000000000')).toBeUndefined()
  })
  it('an absolute id or .. does not stat a file outside the conversation folder', async () => {
    const home = temp()
    const decoyDir = temp()
    const decoy = join(decoyDir, 'secret.pb')
    writeFileSync(decoy, Buffer.alloc(32, 7))
    expect(await agyConversationMark(home, decoy.slice(0, -'.pb'.length))).toBeUndefined()
    expect(await agyConversationMark(home, '..')).toBeUndefined()
  })
})

describe('gemini 0.65.0: a session file after session/load rewrote its records (live chat 4 Nov 2026)', () => {
  /** Recorded 4 Nov 2026 from the real gemini 0.65.0: two turns (read_file, run_shell_command), then two `session/load`s; each load wrote a `$patch` that turns every reply into Part[] (thought parts, functionCall parts). */
  const FILE = readFileSync(new URL('./fixtures/gemini-0.65.0-session-after-load.jsonl', import.meta.url), 'utf8')
  const lines = FILE.split('\n').filter((l) => l.trim() !== '')
  const patchAt = lines.findIndex((l) => l.includes('"$patch"'))

  it('reads back as the turns themselves: no part markers, thoughts only as thinking, each tool step once', () => {
    const conv = parseGeminiConversation(FILE)
    const rows = geminiRecordsToMessages(conv.records, 's1', 1)
    const texts = rows.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [`${m.role}:${p.text}`] : [])))
    expect(texts).toEqual([
      'user:Read notes.txt with your file tool, then run `wc -l notes.txt` in the shell, then answer in one short sentence how many lines it has.',
      'assistant:`notes.txt` has 2 lines.', 'user:Now reply with just the word ok.', 'assistant:ok', 'user:Reply with just the word second.', 'assistant:second',
    ])
    expect(texts.join('\n')).not.toMatch(/\[(Thought|Function Call|Function Response)|Verifying File Access/)
    const tools = rows.flatMap((m) => m.parts.flatMap((p) => (p.type === 'tool_use' ? [p.id] : [])))
    expect(tools).toHaveLength(2)
    expect(new Set(tools).size).toBe(2)
    expect(rows.flatMap((m) => m.parts).filter((p) => p.type === 'thinking').length).toBeGreaterThan(0)
  })

  it('the rewrite itself is no new turn: a mark taken before it sees only the turn sent after the load', () => {
    const before = parseGeminiConversation(lines.slice(0, patchAt).join('\n')).records.filter(isConversationRecord)
    const known = { lastModified: 1, fileSize: 1, leaf: before.at(-1)!.id, ids: before.map((r) => r.id) }
    const after = parseGeminiConversation(FILE).records.filter(isConversationRecord)
    const { fresh, fork } = newGeminiRecords(after, known, 2)
    expect(fork).toBe(false)
    expect(fresh.map((r) => r.type)).toEqual(['user', 'gemini'])
  })
})
