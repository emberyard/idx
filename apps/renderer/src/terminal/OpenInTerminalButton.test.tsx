// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OpenInTerminalButton } from './OpenInTerminalButton.js'

describe('OpenInTerminalButton', () => {
  it('is disabled before the session has a provider id', () => {
    render(<OpenInTerminalButton session={{ id: 's1', projectId: 'p' }} projectPath="/proj" onOpen={vi.fn()} />)
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
  })
  it('asks for a claude handoff (host pauses chat, then resumes)', () => {
    const onOpen = vi.fn()
    render(<OpenInTerminalButton session={{ id: 's1', projectId: 'p', providerSessionId: 'prov' }} projectPath="/proj" remoteControl onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: /Open in terminal/ }))
    expect(onOpen).not.toHaveBeenCalled() // ticket 63: the heads-up comes first
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Open in terminal?' })).getByRole('button', { name: 'Open in terminal' }))
    const arg = onOpen.mock.calls[0]?.[0]
    expect(arg.terminalId).toMatch(/[0-9a-f-]{36}/)
    expect(arg.open).toMatchObject({ projectId: 'p', cwd: '/proj', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
  })
  it("Don't show again: the next click hands off at once (remembered in localStorage)", () => {
    const onOpen = vi.fn()
    render(<OpenInTerminalButton session={{ id: 's1', projectId: 'p', providerSessionId: 'prov' }} projectPath="/proj" onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: /Open in terminal/ }))
    const dialog = screen.getByRole('dialog', { name: 'Open in terminal?' })
    expect(dialog).toHaveTextContent("Don't send from both at once")
    fireEvent.click(within(dialog).getByRole('checkbox', { name: "Don't show again" }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open in terminal' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /Open in terminal/ }))
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('Cancel hands nothing off', () => {
    const onOpen = vi.fn()
    render(<OpenInTerminalButton session={{ id: 's1', projectId: 'p', providerSessionId: 'prov' }} projectPath="/proj" onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: /Open in terminal/ }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Open in terminal?' })).getByRole('button', { name: 'Cancel' }))
    expect(onOpen).not.toHaveBeenCalled()
  })
})
