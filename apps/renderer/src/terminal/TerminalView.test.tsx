// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TerminalRegistryProvider } from './TerminalRegistryContext.js'
import { rerunLabel, TerminalView } from './TerminalView.js'
import type { TerminalRegistry } from './terminal-registry.js'

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
})
const open = { projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }
const fake = (attach: TerminalRegistry['attach']) => ({ attach, detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {} }) as unknown as TerminalRegistry

describe('TerminalView', () => {
  it('shows a loading state until attached', async () => {
    let resolve: (v: { terminalId: string; lease: number }) => void = () => {}
    const reg = fake(() => new Promise((r) => { resolve = r }))
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    expect(screen.getByRole('status').textContent).toMatch(/Starting terminal/)
    await act(async () => { resolve({ terminalId: 't1', lease: 1 }) })
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('shows an error with Retry', async () => {
    const attach = vi.fn().mockRejectedValueOnce(new Error('spawn failed')).mockResolvedValue({ terminalId: 't1', lease: 2 })
    render(<TerminalRegistryProvider registry={fake(attach)}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    expect((await screen.findByRole('alert')).textContent).toContain('spawn failed')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })) })
    expect(attach).toHaveBeenCalledTimes(2)
  })
  it('does not attach while hidden and detaches on unmount', async () => {
    const attach = vi.fn().mockResolvedValue({ terminalId: 't1', lease: 7 })
    const reg = fake(attach)
    const { rerender, unmount } = render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible={false} /></TerminalRegistryProvider>)
    expect(attach).not.toHaveBeenCalled()
    await act(async () => { rerender(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>) })
    unmount()
    expect(reg.detach).toHaveBeenCalledWith('t1', 7)
  })
})

describe('TerminalView restored tab (ticket 69)', () => {
  const restoredFake = (launch: unknown) => {
    const rerun = vi.fn().mockResolvedValue(undefined)
    const reg = { attach: vi.fn().mockResolvedValue({ terminalId: 't1', lease: 1, restored: { savedAt: 1, launch } }), detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {}, rerun } as unknown as TerminalRegistry
    return { reg, rerun }
  }
  it('offers Resume for a chat handoff and runs it only on click', async () => {
    const { reg, rerun } = restoredFake({ type: 'claude-handoff', sessionId: 's1' })
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    const btn = await screen.findByRole('button', { name: 'Resume' })
    expect(rerun).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(btn) })
    expect(rerun).toHaveBeenCalledWith('t1')
    expect(screen.queryByRole('group', { name: 'Restored terminal' })).toBeNull()
  })
  it('offers Run again for a command, nothing for a plain shell', async () => {
    const { reg } = restoredFake({ type: 'command', file: 'npm', args: ['test'] })
    const { unmount } = render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    expect(await screen.findByRole('button', { name: 'Run again' })).toBeTruthy()
    unmount()
    expect(rerunLabel({ savedAt: 1 })).toBeNull()
    expect(rerunLabel({ savedAt: 1, launch: { type: 'claude', resumeId: 'abc' } })).toBe('Resume')
    expect(rerunLabel({ savedAt: 1, launch: { type: 'claude' } })).toBe('Run again')
  })
})

describe('TerminalView start-over note (ticket 375)', () => {
  const refusal = (tail: string) => {
    let exit: (t: string) => void = () => {}
    const rerun = vi.fn().mockResolvedValue(undefined)
    const reg = { attach: vi.fn().mockResolvedValue({ terminalId: 't1', lease: 1 }), detach: vi.fn(), fitAndSync: vi.fn(), onViewport: () => () => {}, rerun,
      onOutput: (_id: string, cb: (t: string) => void) => { exit = cb; return () => {} } } as unknown as TerminalRegistry
    return { reg, rerun, fire: () => exit(tail) }
  }
  it('says so once when the agent refuses the chat, and Start this chat over restarts the terminal', async () => {
    const { reg, rerun, fire } = refusal('claude --session-id x\r\nError: Session ID 0473749d-1bea-40bc-9b7d-d879e7a540a3 is already in use.\r\n')
    const startOver = vi.fn().mockResolvedValue(undefined)
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible recovery={{ startOver }} /></TerminalRegistryProvider>)
    await screen.findByTestId('terminal-view')
    expect(screen.queryByTestId('terminal-start-over')).toBeNull()
    await act(async () => { fire() })
    expect(screen.getByTestId('terminal-start-over').textContent).toMatch(/has no history for this chat/)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start this chat over' })) })
    expect(startOver).toHaveBeenCalledTimes(1)
    expect(rerun).toHaveBeenCalledWith('t1', true)
    expect(screen.queryByTestId('terminal-start-over')).toBeNull()
  })
  it('IDX-1667: another-account screen shows one note with Back to chat; nothing is answered and Start over is not offered', async () => {
    const { reg, rerun, fire } = refusal('This session belongs to another account')
    const backToChat = vi.fn()
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible recovery={{ startOver: vi.fn(), backToChat }} /></TerminalRegistryProvider>)
    await screen.findByTestId('terminal-view')
    await act(async () => { fire() })
    expect(screen.getByTestId('terminal-start-over').textContent).toMatch(/different Claude account/)
    expect(screen.queryByRole('button', { name: 'Start this chat over' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back to chat' })) })
    expect(backToChat).toHaveBeenCalledTimes(1)
    expect(rerun).not.toHaveBeenCalled()
  })
  it('stays silent for any other exit, and without a recovery (a plain terminal)', async () => {
    const a = refusal('Error: Session ID 0473749d-1bea-40bc-9b7d-d879e7a540a3 is already in use.')
    render(<TerminalRegistryProvider registry={a.reg}><TerminalView terminalId="t1" open={open} visible /></TerminalRegistryProvider>)
    await screen.findByTestId('terminal-view')
    await act(async () => { a.fire() })
    expect(screen.queryByTestId('terminal-start-over')).toBeNull()
  })
})
