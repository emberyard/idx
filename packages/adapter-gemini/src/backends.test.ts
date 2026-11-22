import { describe, expect, it } from 'vitest'
import type { IdxPermissionMode } from '@idx/protocol/driver'
import { agyBackend, backendById, decodeProviderId, encodeProviderId, geminiCliBackend, modeFallbackDetail } from './backends.js'
import { stripAnsi } from './strip-ansi.js'

const U = '81ac8133-50a6-46ee-8cb7-9ee120db94ad'

describe('gemini CLI backend (verified against gemini 0.62.0 --help)', () => {
  it('starts with a pre-assigned --session-id', () => {
    expect(geminiCliBackend.launch({ newId: () => U })).toEqual({ file: 'gemini', args: ['--session-id', U], providerSessionId: U })
  })
  it('resumes by full UUID', () => {
    expect(geminiCliBackend.launch({ resumeId: U, newId: () => 'x' })).toEqual({ file: 'gemini', args: ['--resume', U], providerSessionId: U })
  })
  it('maps IDX mode to --approval-mode and passes a user-chosen model through', () => {
    expect(geminiCliBackend.launch({ newId: () => U, mode: 'plan', model: 'm-alias' }).args)
      .toEqual(['--session-id', U, '--approval-mode', 'plan', '--model', 'm-alias'])
    expect(geminiCliBackend.launch({ newId: () => U, mode: 'auto' }).args).toEqual(['--session-id', U, '--approval-mode', 'auto_edit'])
    expect(geminiCliBackend.launch({ newId: () => U, mode: 'ask' }).args).toEqual(['--session-id', U])
  })
  it('maps every IDX mode; unsupported ones fall back to a safer mode with a detail', () => {
    const args = (mode: IdxPermissionMode) => geminiCliBackend.launch({ newId: () => U, mode }).args.slice(2)
    expect(args('accept-edits')).toEqual(['--approval-mode', 'auto_edit'])
    // IDX-1335 (finding 7): never yolo in a terminal; Gemini keeps asking in its own window and the detail says so.
    expect(args('bypass')).toEqual([])
    expect(modeFallbackDetail('gemini', 'bypass')).toMatch(/still asks in its own window/)
    expect(args('dont-ask')).toEqual([])
    expect(modeFallbackDetail('gemini', 'dont-ask')).toMatch(/no deny-unless-allowed mode; using default/)
    expect(modeFallbackDetail('gemini', 'auto')).toMatch(/no classifier mode; using auto_edit/)
    for (const m of ['ask', 'accept-edits', 'plan'] as const) expect(modeFallbackDetail('gemini', m)).toBeUndefined()
    expect(modeFallbackDetail('gemini', undefined)).toBeUndefined()
  })
})

describe('agy backend (antigravity.google/docs/cli/commands/resume, agy 1.3.3 --help)', () => {
  it('starts bare and needs id capture', () => {
    expect(agyBackend.launch({ newId: () => U })).toEqual({ file: 'agy', args: [], providerSessionId: undefined })
    expect(agyBackend.needsIdCapture).toBe(true)
  })
  it('resumes with --conversation <id>', () => {
    expect(agyBackend.launch({ resumeId: U, newId: () => 'x' }).args).toEqual(['--conversation', U])
  })
  it('maps IDX mode to --mode', () => {
    expect(agyBackend.launch({ newId: () => U, mode: 'plan' }).args).toEqual(['--mode', 'plan'])
    // IDX-711: agy 1.4.12 --help lists `--mode auto`
    expect(agyBackend.launch({ newId: () => U, mode: 'auto' }).args).toEqual(['--mode', 'auto'])
    expect(modeFallbackDetail('agy', 'auto')).toBeUndefined()
    expect(agyBackend.launch({ newId: () => U, mode: 'accept-edits' }).args).toEqual(['--mode', 'accept-edits'])
    // IDX-1335 (finding 7): never --dangerously-skip-permissions in a terminal.
    expect(agyBackend.launch({ newId: () => U, mode: 'bypass' }).args).toEqual([])
    expect(agyBackend.launch({ newId: () => U, mode: 'dont-ask' }).args).toEqual([])
    expect(modeFallbackDetail('agy', 'dont-ask')).toMatch(/agy has no deny-unless-allowed mode/)
    expect(modeFallbackDetail('agy', 'bypass')).toMatch(/still asks before commands/)
  })
  it('rejects non-UUID resume ids', () => {
    expect(() => agyBackend.launch({ resumeId: '1; rm', newId: () => 'x' })).toThrow()
  })
})

describe('provider id codec', () => {
  it('round-trips and pins the backend', () => {
    expect(decodeProviderId(encodeProviderId('agy', U))).toEqual({ backend: 'agy', id: U })
    expect(backendById('gemini')).toBe(geminiCliBackend)
    expect(() => decodeProviderId(U)).toThrow()
  })
})

describe('stripAnsi', () => {
  it('removes CSI, OSC and simple escapes', () => {
    expect(stripAnsi('\x1b[1;32mok\x1b[0m \x1b]0;title\x07done\x1b=')).toBe('ok done')
  })
})
