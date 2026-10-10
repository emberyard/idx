// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TerminalRegistryProvider } from './TerminalRegistryContext.js'
import { TerminalView } from './TerminalView.js'
import type { TerminalRegistry } from './terminal-registry.js'

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
})
const open = { projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }
const fake = (attach: TerminalRegistry['attach']) => ({ attach, detach: vi.fn(), fitAndSync: vi.fn() }) as unknown as TerminalRegistry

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
