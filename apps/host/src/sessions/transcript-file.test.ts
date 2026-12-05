import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { realSessionFns } from '@idx/adapter-claude'
import { findTranscriptDir, scopedSessionFns, transcriptFilePath } from './transcript-file.js'

const root = mkdtempSync(join(tmpdir(), 'idx-1667-'))
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

const ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const proj = join(root, 'proj')
const acct = join(root, 'acct')
const def = join(root, 'def')
mkdirSync(proj, { recursive: true })
mkdirSync(join(def, 'projects'), { recursive: true })
mkdirSync(join(acct, 'projects'), { recursive: true })
const file = transcriptFilePath(def, proj, ID)
mkdirSync(join(file, '..'), { recursive: true })
writeFileSync(file, [
  { type: 'user', uuid: 'u1', parentUuid: null, sessionId: ID, timestamp: '2026-12-05T10:00:00Z', cwd: proj, message: { role: 'user', content: 'hello' } },
  { type: 'assistant', uuid: 'a1', parentUuid: 'u1', sessionId: ID, timestamp: '2026-12-05T10:00:01Z', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'hi' }] } },
].map((r) => JSON.stringify(r)).join('\n') + '\n')

describe('IDX-1667: reading a terminal chat back from the folder that holds its transcript', () => {
  it('looks in the chat\'s own folder first, then the other known folders', () => {
    expect(findTranscriptDir([acct, def], proj, ID)).toBe(def)
    expect(findTranscriptDir([def, acct], proj, ID)).toBe(def)
    expect(findTranscriptDir([acct], proj, ID)).toBeUndefined()
  })
  it('the SDK reads (the real ones, fixture folders only) find the file in the folder they are pointed at, and the process env is untouched', async () => {
    const before = process.env.CLAUDE_CONFIG_DIR
    expect((await scopedSessionFns(realSessionFns, acct).getSessionMessages(ID, { dir: proj })).length).toBe(0)
    const rows = await scopedSessionFns(realSessionFns, def).getSessionMessages(ID, { dir: proj })
    expect(rows.map((r) => r.uuid)).toEqual(['u1', 'a1'])
    expect(process.env.CLAUDE_CONFIG_DIR).toBe(before)
  })
})
