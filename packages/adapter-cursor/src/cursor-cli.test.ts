import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isGrokVersion, parseCursorStatus, parseCursorVersion } from './cursor-cli.js'

const fixture = (n: string): string => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8')

describe('cursor cli output (captured live from cursor-agent 2026.01.23-916f423)', () => {
  it('reads the build id from --version', () => {
    expect(parseCursorVersion(fixture('cursor-2026.01.23-version.txt'))).toBe('2026.01.23-916f423')
  })
  it('refuses Grok Build\'s `agent` (same name, different program)', () => {
    const grok = fixture('grok-agent-version.txt')
    expect(isGrokVersion(grok)).toBe(true)
    expect(parseCursorVersion(grok)).toBeUndefined()
  })
  it('refuses unrelated output', () => {
    expect(parseCursorVersion('')).toBeUndefined()
    expect(parseCursorVersion('node v22')).toBeUndefined()
  })
  it('status: "Not logged in" through the spinner escape codes is signed out', () => {
    expect(parseCursorStatus(fixture('cursor-2026.01.23-status-signed-out.txt'), 0)).toBe(false)
  })
  it('status: any other clean output counts as signed in (signed-in text unverified); empty is no answer', () => {
    expect(parseCursorStatus('Logged in as someone', 0)).toBe(true)
    expect(parseCursorStatus('', 0)).toBeUndefined()
    expect(parseCursorStatus('boom', 1)).toBeUndefined()
  })
})
