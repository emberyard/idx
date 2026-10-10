import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { nodePtySpawn } from '@idx/salvage-pty'
import { TerminalService } from './terminal-service.js'

/** Opt-in (IDX_LIVE=1): real PTYs and real CLIs. Never sends a model prompt. */
describe.skipIf(process.env.IDX_LIVE !== '1')('live terminals', () => {
  type Ev = { name: string; payload: Record<string, unknown> }
  const make = (events: Ev[]) => new TerminalService({
    spawn: nodePtySpawn, emit: (name, payload) => { events.push({ name, payload }) }, profileEnv: async () => ({}),
    pauseChatForHandoff: async () => { throw new Error('unused') },
  })
  const text = (events: Ev[]) => events.map((e) => (typeof e.payload.data === 'string' ? e.payload.data : '')).join('')
  const exitOf = (events: Ev[]) => events.find((e) => e.name === 'terminal.exit')?.payload.exitCode

  it('login shell runs a command and the PTY follows resize', async () => {
    const events: Ev[] = []; const svc = make(events)
    await svc.open({ terminalId: 'live-1', projectId: 'p', cwd: tmpdir(), cols: 150, rows: 45 })
    svc.write('live-1', 'stty size\r')
    await vi.waitFor(() => expect(text(events)).toContain('45 150'), { timeout: 10_000 })
    svc.resize('live-1', 101, 33); svc.write('live-1', 'stty size\r')
    await vi.waitFor(() => expect(text(events)).toContain('33 101'), { timeout: 10_000 })
    svc.close('live-1')
  }, 30_000)

  it('exec launch runs gemini --version and exits with its code', async () => {
    const events: Ev[] = []; const svc = make(events)
    await svc.open({ terminalId: 'live-2', projectId: 'p', cwd: tmpdir(), cols: 100, rows: 30, launch: { type: 'command', file: 'gemini', args: ['--version'] } })
    await vi.waitFor(() => expect(exitOf(events)).toBe(0), { timeout: 20_000 })
    expect(text(events)).toMatch(/\d+\.\d+\.\d+/)
  }, 30_000)

  it('exec launch runs agy --version (Antigravity CLI) and exits 0', async () => {
    const events: Ev[] = []; const svc = make(events)
    await svc.open({ terminalId: 'live-3', projectId: 'p', cwd: tmpdir(), cols: 100, rows: 30, launch: { type: 'command', file: 'agy', args: ['--version'] } })
    await vi.waitFor(() => expect(exitOf(events)).toBeDefined(), { timeout: 20_000 })
    expect(exitOf(events)).toBe(0)
    expect(text(events)).toMatch(/\d+\.\d+\.\d+/)
  }, 30_000)
})
