import { describe, expect, it } from 'vitest'
import {
  CLAUDE_SESSION_POLL, FILES, GEMINI, PROFILES, TERMINAL,
  FilesReadParamsSchema, FilesTreeParamsSchema, ProfilesFileSchema,
  SUBSYSTEM_E_EVENTS, SUBSYSTEM_E_METHODS, TerminalDataEventSchema, TerminalOpenParamsSchema,
} from '../src/index.js'

const base = { terminalId: 't1', projectId: 'p1', cwd: '/tmp', cols: 120, rows: 40 }

describe('subsystem E protocol', () => {
  it('pins contract constants', () => {
    expect(TERMINAL.scrollbackLines).toBe(5000)
    expect(TERMINAL.flushMs).toBe(16)
    expect(CLAUDE_SESSION_POLL.maxAttempts).toBe(15)
    expect(FILES.readMaxBytes).toBe(2 * 1024 * 1024)
    expect(PROFILES.fileName).toBe('profiles.json')
    expect(GEMINI.agyLastConversations).toBe('.gemini/antigravity-cli/cache/last_conversations.json')
  })
  it('accepts a claude handoff with remote control', () => {
    const p = TerminalOpenParamsSchema.parse({ ...base, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
    expect(p.launch?.type).toBe('claude-handoff')
  })
  it('rejects a shell-unsafe resume id', () => {
    expect(() => TerminalOpenParamsSchema.parse({ ...base, launch: { type: 'claude', resumeId: 'x; rm -rf ~' } })).toThrow()
  })
  it('rejects zero-size terminals', () => {
    expect(() => TerminalOpenParamsSchema.parse({ ...base, cols: 0 })).toThrow()
  })
  it('carries offset, exit and provider id on terminal.data', () => {
    expect(TerminalDataEventSchema.parse({ terminalId: 't', offset: 0, data: 'x' }).data).toBe('x')
    expect(TerminalDataEventSchema.parse({ terminalId: 't', exit: { exitCode: 1 } }).exit?.exitCode).toBe(1)
    expect(TerminalDataEventSchema.parse({ terminalId: 't', providerSessionId: 'abc' }).providerSessionId).toBe('abc')
  })
  it('defaults files params', () => {
    expect(FilesTreeParamsSchema.parse({ root: '/r' })).toEqual({ root: '/r', dir: '', depth: 1 })
    expect(FilesReadParamsSchema.parse({ root: '/r', path: 'a' }).as).toBe('text')
  })
  it('requires at least one profile', () => {
    expect(() => ProfilesFileSchema.parse({ version: 1, profiles: [] })).toThrow()
  })
  it('lists every subsystem E method and event', () => {
    expect(Object.keys(SUBSYSTEM_E_METHODS).sort()).toEqual([
      'files.read', 'files.reveal', 'files.tree', 'files.watch', 'profile.list',
      'terminal.close', 'terminal.open', 'terminal.resize', 'terminal.write',
    ])
    expect(Object.keys(SUBSYSTEM_E_EVENTS).sort()).toEqual(['files.changed', 'terminal.data'])
  })
})
