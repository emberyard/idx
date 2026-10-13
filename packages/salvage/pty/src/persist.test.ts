import { mkdtempSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { looksLikePasswordPrompt, renderRestored, restoreDivider, sttyIsSecretInput, TerminalStore, trimScrollback } from './persist.js'

const limits = { maxChars: 1000, maxAgeMs: 10_000, maxEntries: 3 }
const dir = () => join(mkdtempSync(join(tmpdir(), 'idx-term-')), 'terminals')
const rec = (id: string, savedAt: number, scrollback = 'hi\r\n') => ({ id, projectId: 'p1', cwd: '/tmp', savedAt, scrollback })

describe('TerminalStore', () => {
  it('round-trips a record, owner-only, with no temp file left', () => {
    const d = dir(); const s = new TerminalStore(d, limits)
    s.save({ ...rec('term-1', 100), launch: { type: 'command', file: 'npm', args: ['test'] } })
    expect(s.load('term-1', 200)).toMatchObject({ v: 1, id: 'term-1', cwd: '/tmp', launch: { type: 'command', file: 'npm' } })
    expect(readdirSync(d)).toEqual(['term-1.json'])
    expect(statSync(join(d, 'term-1.json')).mode & 0o777).toBe(0o600)
  })
  it('caps scrollback at maxChars, cut at a line start', () => {
    const s = new TerminalStore(dir(), { ...limits, maxChars: 10 })
    s.save(rec('t', 1, 'aaaa\nbbbb\ncccc\n'))
    expect(s.load('t', 2)?.scrollback).toBe('cccc\n')
    expect(trimScrollback('0123456789abc', 5)).toBe('89abc')
  })
  it('expires old records on load and refuses unsafe ids', () => {
    const s = new TerminalStore(dir(), limits)
    s.save(rec('old', 0))
    expect(s.load('old', 20_000)).toBeNull()
    expect(s.load('old', 1)).toBeNull() // deleted by the expired load
    s.save(rec('../evil', 1))
    expect(s.load('../evil', 1)).toBeNull()
  })
  it('delete removes the record; corrupt files load as null', () => {
    const d = dir(); const s = new TerminalStore(d, limits)
    s.save(rec('a', 1)); s.delete('a')
    expect(s.load('a', 1)).toBeNull()
    writeFileSync(join(d, 'b.json'), '{not json')
    expect(s.load('b', 1)).toBeNull()
  })
  it('prune drops expired, keeps the newest maxEntries, removes temp files', () => {
    const d = dir(); const s = new TerminalStore(d, limits)
    const now = Date.now()
    for (const [i, id] of ['a', 'b', 'c', 'd', 'e'].entries()) {
      s.save(rec(id, now))
      const t = (now - (i === 4 ? 60_000 : i * 1000)) / 1000
      utimesSync(join(d, `${id}.json`), t, t)
    }
    writeFileSync(join(d, 'x.json.9.tmp'), '')
    const removed = s.prune(now)
    expect(removed.sort()).toEqual(['d', 'e'])
    expect(readdirSync(d).sort()).toEqual(['a.json', 'b.json', 'c.json'])
  })
})

describe('renderRestored', () => {
  it('keeps SGR (re-dimmed), drops cursor/alt-screen/OSC sequences and control chars', () => {
    const out = renderRestored('\x1b[?1049h\x1b[2J\x1b[H\x1b]0;title\x07\x1b[31mred\x1b[0m ok\x07\r\nnext\r\n')
    expect(out).not.toMatch(/\?1049|\[2J|\[H|title|\x07/)
    expect(out).toContain('\x1b[31m\x1b[2mred\x1b[0m\x1b[2m ok')
    expect(out.startsWith('\x1b[0m\x1b[2m')).toBe(true)
    expect(out.endsWith('next\x1b[0m\r\n')).toBe(true)
  })
  it('collapses CR-overwritten progress lines and trailing blank lines', () => {
    expect(renderRestored('10%\r50%\r100%\r\n\r\n\r\n')).toBe('\x1b[0m\x1b[2m100%\x1b[0m\r\n')
    expect(renderRestored('\r\n  \r\n')).toBe('')
  })
  it('keeps a zsh-echoed command line (`…\\r\\r\\n`) and its prompt', () => {
    expect(renderRestored('%    \r \r\r~/p % ls -la\x1b[?2004l\r\r\nfile\r\n')).toBe('\x1b[0m\x1b[2m~/p % ls -la\r\nfile\x1b[0m\r\n')
  })
  it('drops C1 (8-bit) CSI/OSC forms and C1 controls', () => {
    expect(renderRestored('line1\r\nline2\u009b2J\u009d52;c;QUJD\u0007\r\nline3\u0085')).toBe('\x1b[0m\x1b[2mline1\r\nline2\r\nline3\x1b[0m\r\n')
  })
  it('drops OSC 52 clipboard writes', () => {
    expect(renderRestored('a\x1b]52;c;c2VjcmV0\x1b\\b')).toBe('\x1b[0m\x1b[2mab\x1b[0m\r\n')
  })
})

describe('restoreDivider', () => {
  it('names the time, and the date when not today', () => {
    const at = new Date(2026, 9, 13, 5, 7).getTime()
    expect(restoreDivider(at, at + 1000)).toMatch(/Restored from .*05.07.* · new shell below/)
    expect(restoreDivider(at, at + 3 * 86_400_000)).toMatch(/13 Oct|Oct 13/)
  })
})

describe('secret-input heuristics', () => {
  it.each([
    'Password:', '[sudo] password for rahul: ', "rahul@box's password: ", "Enter passphrase for key '/Users/r/.ssh/id':",
    'Enter PIN: ', 'Paste your API key: ', 'out\r\n\x1b[1mPassword:\x1b[0m ', 'Enter code: ', 'Authentication code:', '2FA:', 'Contraseña:',
  ])('detects %j', (t) => expect(looksLikePasswordPrompt(t)).toBe(true))
  it.each(['rahul@mac ~ % ', 'password reset done\r\n', 'echo password\r\n$ ', '', '~/passwords> ', '~/token-tool: ', '/Users/r/passwords $ '])('ignores %j', (t) => expect(looksLikePasswordPrompt(t)).toBe(false))
  it('reads stty: echo off + canonical = secret input; raw TUIs are not', () => {
    expect(sttyIsSecretInput('lflags: icanon isig iexten -echo echoe -echok')).toBe(true)
    expect(sttyIsSecretInput('lflags: -icanon -isig -iexten -echo')).toBe(false)
    expect(sttyIsSecretInput('lflags: icanon isig iexten echo echoe')).toBe(false)
  })
})
