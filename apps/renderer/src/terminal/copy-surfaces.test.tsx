import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { shortcutCollisions, SHORTCUTS } from '@idx/protocol/config'
import { CommandPalette } from '../palette/CommandPalette'
import { SessionHeader } from '../chat/SessionHeader'
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures'
import { renderWithIdx } from '../test/render'
import { TerminalRegistryProvider } from './TerminalRegistryContext'
import type { TerminalCopyResult, TerminalRegistry } from './terminal-registry'

/** IDX-304: the Copy terminal output entries on the surfaces that are not the terminal's own toolbar. */
const text = 'ok\n┌──┐'
const fakeRegistry = (): TerminalRegistry & { reads: unknown[] } => {
  const reads: unknown[] = []
  return {
    reads,
    front: () => 't1', hasSelection: () => false, selectAll: () => true, mouseCaptured: () => false, redrawVisible: () => 1,
    readText: async (id: string, scope: unknown): Promise<TerminalCopyResult> => { reads.push([id, scope]); return { text, lines: 2, chars: text.length, capped: false, scrollbackLimit: 5000, alt: false } },
  } as unknown as TerminalRegistry & { reads: unknown[] }
}
let written: string[]
beforeEach(() => {
  written = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { written.push(t) }), readText: async () => written.at(-1) ?? '' } })
})

describe('IDX-304 chat menu (Terminal view)', () => {
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1' })
  const base = {
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) }, sessions: { s1 },
    messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] },
  }
  const open = async (user: ReturnType<typeof renderWithIdx>['user']) => {
    await user.click(screen.getByRole('button', { name: 'More chat actions' }))
    return screen.getByRole('menu', { name: 'Chat' })
  }

  it('offers Copy terminal output with its choices when the chat is shown as a terminal, and copies', async () => {
    const reg = fakeRegistry()
    const state = { ...base, terminals: { p1: [{ id: 'tt1', launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false }, inChat: true as const }] } }
    const { user } = renderWithIdx(<TerminalRegistryProvider registry={reg}><SessionHeader /></TerminalRegistryProvider>, { state })
    const menu = await open(user)
    await user.click(within(menu).getByRole('menuitem', { name: 'More' }))
    await user.click(within(menu).getByRole('menuitem', { name: 'Copy' })) // IDX-1183 (R3-28): Copy sits under More
    await user.click(within(menu).getByRole('menuitem', { name: /Copy terminal output/ }))
    const sub = screen.getByRole('menu', { name: 'Chat' })
    for (const name of [/^Whole scrollback/, /^Last 100 lines/, /^Last 500 lines/, /^Last 2,000 lines/, /^Visible screen only/, /^Select all/]) // ticket 632: Current selection is left out while nothing is selected
      expect(within(sub).getByRole('menuitem', { name })).toBeInTheDocument()
    await user.click(within(sub).getByRole('menuitem', { name: /Visible screen only/ }))
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(text))
    expect(reg.reads).toEqual([['tt1', { kind: 'screen' }]])
  })

  it('has no terminal entry in the Chat view', async () => {
    const { user } = renderWithIdx(<TerminalRegistryProvider registry={fakeRegistry()}><SessionHeader /></TerminalRegistryProvider>, { state: base })
    expect(within(await open(user)).queryByRole('menuitem', { name: /Copy terminal output/ })).toBeNull()
  })
})

describe('IDX-304 ⌘K', () => {
  const state = { paletteOpen: true, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'idx' }) } }
  it('lists Copy terminal output (with its key) while a terminal is on screen, and runs it', async () => {
    const reg = fakeRegistry()
    const { user } = renderWithIdx(<TerminalRegistryProvider registry={reg}><CommandPalette /></TerminalRegistryProvider>, { state })
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'copy terminal')
    const opts = screen.getAllByRole('option')
    expect(opts[0]).toHaveTextContent('Copy terminal output')
    expect(opts[0]).toHaveTextContent('⌘⇧O')
    expect(opts.map((o) => o.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('last 500 lines'), expect.stringContaining('visible screen')]))
    await user.click(opts.find((o) => /last 500 lines/.test(o.textContent ?? ''))!)
    await waitFor(() => expect(reg.reads).toEqual([['t1', { kind: 'lastLines', count: 500 }]]))
  })
  it('hides it when no terminal is on screen', async () => {
    const reg = { ...fakeRegistry(), front: () => null } as unknown as TerminalRegistry
    const { user } = renderWithIdx(<TerminalRegistryProvider registry={reg}><CommandPalette /></TerminalRegistryProvider>, { state })
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'copy terminal')
    expect(screen.queryAllByRole('option').some((o) => /Copy terminal output/.test(o.textContent ?? ''))).toBe(false)
  })
})

describe('IDX-304 shortcut', () => {
  it('⌘⇧O collides with nothing (macOS-wide or elsewhere in IDX) and sits in the shared table once', () => {
    expect(shortcutCollisions('terminal.copyOutput')).toEqual([])
    expect(SHORTCUTS.filter((s) => (s.keys as readonly string[]).includes('mod+shift+o'))).toHaveLength(1)
  })
})

describe('ticket 1247 Select All is native outside a terminal', () => {
  it('the window no longer answers a select-all menu command: ⌘A in a text box, field or editable block is the OS select-all, untouched', async () => {
    const reg = fakeRegistry() as unknown as TerminalRegistry & { selectAll: ReturnType<typeof vi.fn> }
    reg.selectAll = vi.fn(() => true)
    const exec = vi.fn(() => true)
    document.execCommand = exec as never
    const { TerminalCopyKeys } = await import('./TerminalCopyKeys')
    const { render, act } = await import('@testing-library/react')
    let fire: (c: string) => void = () => {}
    const { getPreloadMock } = await import('../test/preloadMock')
    vi.mocked(getPreloadMock().onMenuCommand).mockImplementation(((cb: (c: string) => void) => { fire = cb; return () => {} }) as never)
    render(<TerminalRegistryProvider registry={reg}><input data-testid="field" /><textarea data-testid="box" /><div data-testid="edit" contentEditable /><TerminalCopyKeys /></TerminalRegistryProvider>)
    for (const id of ['field', 'box', 'edit']) {
      const el = document.querySelector(`[data-testid=${id}]`) as HTMLElement
      el.focus()
      const ev = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })
      el.dispatchEvent(ev)
      expect(ev.defaultPrevented, id).toBe(false)
    }
    act(() => fire('select-all'))
    expect(reg.selectAll).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
  })
})
