import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readLastConversations, watchAgyConversation } from './agy-session.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

const U1 = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
const U2 = 'f9e8d7c6-b5a4-3210-fedc-ba9876543210'

describe('agy last_conversations.json', () => {
  it('reads the workspace → conversation map, tolerating junk', async () => {
    const f = join(mkTmp('idx-agy-'), 'last.json')
    writeFileSync(f, JSON.stringify({ '/p': U1, '/q': 7 }))
    expect(await readLastConversations(f)).toEqual({ '/p': U1 })
    expect(await readLastConversations(`${f}.missing`)).toEqual({})
  })
  it('resolves when this cwd gets a new conversation id', async () => {
    const f = join(mkTmp('idx-agy-'), 'last.json')
    writeFileSync(f, JSON.stringify({ '/p': U1 }))
    const w = watchAgyConversation({ file: f, cwd: '/p', before: U1, intervalMs: 5, maxAttempts: 40 })
    setTimeout(() => writeFileSync(f, JSON.stringify({ '/p': U2 })), 20)
    expect(await w.result).toBe(U2)
  })
  it('gives up after maxAttempts and supports cancel', async () => {
    const f = join(mkTmp('idx-agy-'), 'last.json')
    expect(await watchAgyConversation({ file: f, cwd: '/p', before: undefined, intervalMs: 1, maxAttempts: 2 }).result).toBeNull()
    const w = watchAgyConversation({ file: f, cwd: '/p', before: undefined, intervalMs: 10_000, maxAttempts: 9 })
    w.cancel()
    expect(await w.result).toBeNull()
  })
})
