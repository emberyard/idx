import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildPtyEnv, loadEnvFile, resolveCwd } from './env.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

describe('loadEnvFile', () => {
  it('parses KEY=VALUE, skips comments/blank lines, strips quotes', () => {
    const dir = mkTmp('idx-env-')
    writeFileSync(join(dir, '.env'), '# c\n\nA=1\nB="two"\nC=\'three\'\nbad line\n=nokey\n')
    expect(loadEnvFile(dir)).toEqual({ A: '1', B: 'two', C: 'three' })
  })
  it('returns {} when there is no .env', () => {
    expect(loadEnvFile(mkTmp('idx-env-'))).toEqual({})
  })
})

describe('buildPtyEnv', () => {
  const env = buildPtyEnv({
    base: { PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', TERM: 'dumb', SHARED: 'base' },
    projectEnv: { SHARED: 'project', ONLY_PROJECT: 'p' },
    profileEnv: { SHARED: 'profile', CLAUDE_CODE_USE_BEDROCK: '1' },
    projectPath: '/proj',
    terminalId: 't9',
  })
  it('strips ELECTRON_RUN_AS_NODE', () => expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined())
  it('layers base < project .env < profile', () => {
    expect(env.SHARED).toBe('profile')
    expect(env.ONLY_PROJECT).toBe('p')
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBe('1')
  })
  it('IDX vars always win', () => {
    expect(env.TERM).toBe('xterm-256color')
    expect(env.COLORTERM).toBe('truecolor')
    expect(env.IDX).toBe('1')
    expect(env.IDX_TERMINAL_ID).toBe('t9')
    expect(env.IDX_PROJECT_PATH).toBe('/proj')
  })
})

describe('resolveCwd', () => {
  it('keeps an existing cwd', () => expect(resolveCwd('/a', '/home', () => true)).toEqual({ cwd: '/a', missing: false }))
  it('falls back to home when missing', () => expect(resolveCwd('/gone', '/home', () => false)).toEqual({ cwd: '/home', missing: true }))
})
