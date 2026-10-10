// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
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
    const arg = onOpen.mock.calls[0]?.[0]
    expect(arg.terminalId).toMatch(/[0-9a-f-]{36}/)
    expect(arg.open).toMatchObject({ projectId: 'p', cwd: '/proj', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
  })
})
