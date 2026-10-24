import { describe, expect, it } from 'vitest'
import { cleanShellText, PASTE_END, PASTE_START, shellPayload } from './shell-payload'

describe('IDX-541 the bytes Run and Paste send', () => {
  it('a single line is typed as is; Run adds Return, Paste does not', () => {
    expect(shellPayload('echo ok', { run: true, bracketed: true })).toBe('echo ok\r')
    expect(shellPayload('echo ok', { run: false, bracketed: true })).toBe('echo ok')
    expect(shellPayload('echo ok', { run: true, bracketed: false })).toBe('echo ok\r')
  })
  it('several lines go as ONE bracketed paste, then Return for Run', () => {
    expect(shellPayload('cd a\nls', { run: true, bracketed: true })).toBe(`${PASTE_START}cd a\nls${PASTE_END}\r`)
    expect(shellPayload('cd a\nls', { run: false, bracketed: true })).toBe(`${PASTE_START}cd a\nls${PASTE_END}`)
  })
  it('several lines into a shell without bracketed paste send nothing (they would run one by one)', () => {
    expect(shellPayload('cd a\nls', { run: true, bracketed: false })).toBeNull()
    expect(shellPayload('cd a\nls', { run: false, bracketed: false })).toBeNull()
  })
  it('a tab would trigger completion when typed: it goes bracketed, or becomes spaces', () => {
    expect(shellPayload('echo\ta', { run: true, bracketed: true })).toBe(`${PASTE_START}echo\ta${PASTE_END}\r`)
    expect(shellPayload('echo\ta', { run: true, bracketed: false })).toBe('echo  a\r')
  })
  it('the end marker inside the text cannot end the paste early: ESC and other control characters are dropped', () => {
    const evil = `echo hi\n${PASTE_END}rm -rf ~\n`
    const p = shellPayload(evil, { run: false, bracketed: true })!
    expect(p.startsWith(PASTE_START)).toBe(true)
    expect(p.endsWith(PASTE_END)).toBe(true)
    expect(p.slice(PASTE_START.length, -PASTE_END.length)).not.toContain('\x1b')
    expect(p.split(PASTE_END).length).toBe(2)
    expect(cleanShellText('a\x00b\x07c\x7fd\u0085e\u2028f')).toBe('abcdef')
    // text that reads as one command but is another: direction overrides and zero-width characters go too
    expect(cleanShellText('ls \u202etxt.sh\u202c \u200bx\ufeff')).toBe('ls txt.sh x')
  })
  it('CRLF becomes LF, trailing space is trimmed and an empty text sends nothing', () => {
    expect(cleanShellText('a\r\nb\r\n\r\n')).toBe('a\nb')
    expect(shellPayload('  \n ', { run: true, bracketed: true })).toBeNull()
  })
  it('a lone Return typed inside the text cannot sneak in as a second command', () => {
    expect(shellPayload('echo a\rrm x', { run: false, bracketed: true })).toBe(`${PASTE_START}echo a\nrm x${PASTE_END}`)
  })
})
