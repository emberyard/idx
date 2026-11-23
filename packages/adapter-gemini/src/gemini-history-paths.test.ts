import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agyConversationMark, projectTempDirs } from './gemini-history.js'

// IDX-1366 (ports #1047): names read from Gemini's registry, and conversation ids, stay inside Gemini's folders.
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'IDX-1366-gemhist-')); dirs.push(d); return d }

describe('IDX-1366 Gemini history paths', () => {
  it('a registry slug of `..` (or a backslash, NUL, overlong name) never names a folder outside .gemini/tmp', async () => {
    const home = tmp()
    mkdirSync(join(home, '.gemini', 'tmp', 'good'), { recursive: true })
    for (const slug of ['..', '.', 'a\\..\\..', 'a\0b', 'x'.repeat(300)]) {
      writeFileSync(join(home, '.gemini', 'projects.json'), JSON.stringify({ projects: { '/w/p': slug } }))
      const got = await projectTempDirs(home, '/w/p')
      expect(got, JSON.stringify(slug)).toEqual([])
    }
    writeFileSync(join(home, '.gemini', 'projects.json'), JSON.stringify({ projects: { '/w/p': 'good' } }))
    expect(await projectTempDirs(home, '/w/p')).toEqual([join(home, '.gemini', 'tmp', 'good')])
  })
  it('an agy conversation id cannot point at a file outside the conversations folder', async () => {
    const home = tmp()
    mkdirSync(join(home, '.gemini', 'antigravity-cli', 'conversations'), { recursive: true })
    writeFileSync(join(home, 'secret.pb'), 'x')
    expect(await agyConversationMark(home, '../../../secret')).toBeUndefined()
    writeFileSync(join(home, '.gemini', 'antigravity-cli', 'conversations', 'abc_123.pb'), 'yy')
    expect((await agyConversationMark(home, 'abc_123'))?.fileSize).toBe(2)
  })
})
