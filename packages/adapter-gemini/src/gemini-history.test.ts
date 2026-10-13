import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  agyConversationMark, findGeminiSessionFile, geminiRecordsToMessages, newGeminiRecords, parseGeminiConversation, readGeminiSnapshot,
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
})
