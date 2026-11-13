import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  return {
    ...actual,
    readFile: async (p: Parameters<typeof actual.readFile>[0], enc?: Parameters<typeof actual.readFile>[1]) => {
      if (String(p).endsWith('.jsonl')) throw new Error('full read')
      return actual.readFile(p, enc)
    },
  }
})

import { findGeminiSessionFile } from './gemini-history.js'

const SID = '81daf9f6-c460-4cf5-ae3c-e74112e41015'
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('findGeminiSessionFile reads only a head', () => {
  it('finds the session id in the first bytes when a full read would throw', async () => {
    const home = mkdtempSync(join(tmpdir(), 'idx77-head-'))
    dirs.push(home)
    const cwd = '/work/my project'
    mkdirSync(join(home, '.gemini/tmp/my-project/chats'), { recursive: true })
    writeFileSync(join(home, '.gemini/projects.json'), JSON.stringify({ projects: { [cwd]: 'my-project' } }))
    const file = join(home, '.gemini/tmp/my-project/chats/session-2026-10-13T02-27-81daf9f6.jsonl')
    writeFileSync(file, `${JSON.stringify({ sessionId: SID })}\n${'x'.repeat(8000)}`)
    expect(await findGeminiSessionFile({ home, cwd, sessionId: SID })).toBe(file)
  })
})
