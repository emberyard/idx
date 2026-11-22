// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TERMINAL_COPY } from '@idx/protocol/config'
import { useToasts } from '../ui/Toast'
import { copyTerminalOutput, copyToastLines, saveFileName, saveTerminalOutput, scopeName, terminalCopyEntries, type CopySource } from './copy-action.js'
import { getPreloadMock as pm } from '../test/preloadMock'
import { TerminalCopyKeys } from './TerminalCopyKeys.js'
import { TerminalRegistryProvider } from './TerminalRegistryContext.js'
import { TerminalToolbar } from './TerminalToolbar.js'
import type { TerminalCopyResult, TerminalRegistry } from './terminal-registry.js'
import type { CopyScope } from './copy-text.js'

const result = (text: string, o: Partial<TerminalCopyResult> = {}): TerminalCopyResult => ({ text, lines: text === '' ? 0 : text.split('\n').length, chars: text.length, capped: false, scrollbackLimit: 5000, alt: false, ...o })
function source(text: string, o: { selection?: boolean; extra?: Partial<TerminalCopyResult> } = {}): CopySource & { reads: Array<[string, CopyScope]> } {
  const reads: Array<[string, CopyScope]> = []
  return {
    reads,
    front: () => 't1',
    hasSelection: () => o.selection === true,
    selectAll: vi.fn(() => true),
    readText: async (id, scope) => { reads.push([id, scope]); return result(text, o.extra) },
  }
}
const toasts = (): Array<{ title: string; description?: string | undefined; tone?: string | undefined }> => useToasts.getState().items
let written: string[]
beforeEach(() => {
  written = []
  act(() => { useToasts.setState({ items: [] }) })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { written.push(t) }) } })
})

describe('IDX-304 copyTerminalOutput', () => {
  it('puts plain text on the clipboard, unchanged, and says what was copied with counts', async () => {
    const src = source('line one\n┌──┐\nline three')
    await copyTerminalOutput(src, 't1', { kind: 'scrollback' })
    expect(written).toEqual(['line one\n┌──┐\nline three'])
    expect(toasts()[0]).toMatchObject({ title: 'Copied whole scrollback', description: '3 lines · 24 characters', tone: 'success' })
    expect(src.reads).toEqual([['t1', { kind: 'scrollback' }]])
  })

  it('writes text/plain only: the clipboard API gets a string, never HTML', async () => {
    await copyTerminalOutput(source('<b>bold</b> & more'), 't1', { kind: 'screen' })
    expect(written).toEqual(['<b>bold</b> & more'])
    expect((navigator.clipboard as unknown as { writeText: ReturnType<typeof vi.fn> }).writeText.mock.calls[0]?.every((a) => typeof a === 'string')).toBe(true)
    expect('write' in navigator.clipboard).toBe(false)
  })

  it('goes to the terminal in front when no id is given', async () => {
    const src = source('x')
    await copyTerminalOutput(src, null, { kind: 'lastLines', count: 500 })
    expect(src.reads).toEqual([['t1', { kind: 'lastLines', count: 500 }]])
    expect(toasts()[0]?.title).toBe('Copied last 500 lines')
  })

  it('shows the secrets notice only when the text looks like it holds a key, and never alters the text', async () => {
    const text = 'export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz'
    await copyTerminalOutput(source(text), 't1', { kind: 'scrollback' })
    expect(written).toEqual([text])
    expect(toasts()[0]?.description).toContain(TERMINAL_COPY.secretNotice)
    expect(toasts()[0]?.tone).toBe('warning')
    act(() => { useToasts.setState({ items: [] }) })
    await copyTerminalOutput(source('all tests passed'), 't1', { kind: 'scrollback' })
    expect(toasts()[0]?.description).not.toContain('secrets')
  })

  it('warns above the size limit and when the terminal had already dropped older lines', () => {
    const big = result('x', { chars: TERMINAL_COPY.warnChars + 1, capped: true })
    const t = copyToastLines(big, { kind: 'scrollback' })
    expect(t.tone).toBe('warning')
    expect(t.description).toContain(TERMINAL_COPY.copy.large)
    expect(t.description).toContain('last 5,000 lines')
    expect(copyToastLines(big, { kind: 'screen' }).description).not.toContain('last 5,000 lines')
    expect(copyToastLines(result('x'), { kind: 'scrollback' }).description).not.toContain('Large')
  })

  it('says so when there is nothing to copy, nothing is written', async () => {
    expect(await copyTerminalOutput(source(''), 't1', { kind: 'selection' })).toBeNull()
    expect(written).toEqual([])
    expect(toasts()[0]?.title).toBe('Select text first')
    expect(await copyTerminalOutput(source(''), 't1', { kind: 'scrollback' })).toBeNull()
    expect(toasts()[1]?.title).toBe('Nothing to copy yet')
  })

  it('a terminal that is not in this window, or a refused clipboard write, is said plainly', async () => {
    const gone: CopySource = { ...source('x'), front: () => null }
    await copyTerminalOutput(gone, null, { kind: 'scrollback' })
    expect(toasts()[0]?.title).toBe('No terminal is open in this window')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
    await copyTerminalOutput(source('x'), 't1', { kind: 'scrollback' })
    expect(toasts().at(-1)).toMatchObject({ title: "Couldn't copy the terminal output", description: 'denied', tone: 'error' })
  })

  it('names every scope', () => {
    expect(['scrollback', 'screen', 'selection'].map((kind) => scopeName({ kind } as CopyScope))).toEqual(['whole scrollback', 'visible screen', 'selection'])
    expect(scopeName({ kind: 'lastLines', count: 2000 })).toBe('last 2,000 lines')
  })
})

describe('IDX-304 the Copy… entries', () => {
  it('offer whole scrollback, last 100 / 500 / 2,000 lines, visible screen and selection, with Select all', () => {
    const e = terminalCopyEntries(source('x', { selection: true }), 't1')
    const labels = e.flatMap((x) => (x.kind === 'item' ? [x.label] : []))
    expect(labels).toEqual(['Whole scrollback', 'Last 100 lines', 'Last 500 lines', 'Last 2,000 lines', 'Visible screen only', 'Current selection', 'Save as file…', 'Select all'])
    expect(e.find((x) => x.id === 'copy-scrollback')).toMatchObject({ keys: 'mod+shift+o' })
  })
  it('Current selection is off until text is selected', () => {
    const none = terminalCopyEntries(source('x'), 't1').find((x) => x.id === 'copy-selection')
    expect(none).toMatchObject({ disabled: true, description: 'Select text first' })
    expect(terminalCopyEntries(source('x', { selection: true }), 't1').find((x) => x.id === 'copy-selection')).toMatchObject({ disabled: false })
  })
  it('Save as file… is in the menu', () => {
    expect(terminalCopyEntries(source('x'), 't1').some((x) => x.id === 'copy-save')).toBe(true)
  })
})

describe('IDX-304 toolbar and keys', () => {
  const registry = (src: CopySource & { mouse?: boolean }) => ({ ...src, mouseCaptured: () => src.mouse === true }) as unknown as TerminalRegistry

  it('the Copy… button opens the menu; picking an item copies that part', async () => {
    const src = source('hello\nworld')
    render(<TerminalRegistryProvider registry={registry(src)}><TerminalToolbar terminalId="t1" ready /></TerminalRegistryProvider>)
    const btn = screen.getByRole('button', { name: 'Copy terminal output' })
    expect(btn.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(btn)
    fireEvent.click(await screen.findByRole('menuitem', { name: /Last 500 lines/ }))
    await waitFor(() => expect(written).toEqual(['hello\nworld']))
    expect(src.reads.at(-1)).toEqual(['t1', { kind: 'lastLines', count: 500 }])
  })

  it('the button waits until the terminal is ready, and the Option-drag hint shows only while the program has the mouse', () => {
    const src = source('x')
    const { rerender } = render(<TerminalRegistryProvider registry={registry(src)}><TerminalToolbar terminalId="t1" ready={false} /></TerminalRegistryProvider>)
    expect((screen.getByRole('button', { name: 'Copy terminal output' }) as HTMLButtonElement).disabled).toBe(true)
    rerender(<TerminalRegistryProvider registry={registry({ ...src, mouse: true })}><TerminalToolbar terminalId="t1" ready /></TerminalRegistryProvider>)
    expect(screen.getByTestId('terminal-select-hint').textContent).toBe(TERMINAL_COPY.copy.selectHint)
  })

  it('Current selection is read fresh each time the menu opens (a selection made after the toolbar rendered counts)', async () => {
    const sel = { selection: false }
    const src = source('picked text', sel)
    render(<TerminalRegistryProvider registry={registry(src)}><TerminalToolbar terminalId="t1" ready /></TerminalRegistryProvider>)
    const open = async (): Promise<HTMLElement> => { fireEvent.click(screen.getByRole('button', { name: 'Copy terminal output' })); return screen.findByRole('menuitem', { name: /Current selection/ }) }
    expect((await open()).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Copy terminal output' })) // closes it
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    sel.selection = true
    expect((await open()).getAttribute('aria-disabled')).toBeNull()
  })

  it('⌘⇧O copies the whole scrollback of the terminal in front', async () => {
    const src = source('from the front terminal')
    render(<TerminalRegistryProvider registry={registry(src)}><TerminalCopyKeys /></TerminalRegistryProvider>)
    fireEvent.keyDown(window, { key: 'o', metaKey: true, shiftKey: true })
    await waitFor(() => expect(written).toEqual(['from the front terminal']))
    expect(src.reads).toEqual([['t1', { kind: 'scrollback' }]])
  })
})

describe('ticket 304 Save as file…', () => {
  it('names the file by date and time, .txt', () => {
    expect(saveFileName(new Date(2026, 9, 15, 9, 5, 7))).toBe('terminal-output-20261015-090507.txt')
  })
  it('saves the whole scrollback through the native dialog and says where, with Show in Finder', async () => {
    const src = source('a\nb\nAKIAIOSFODNN7EXAMPLE')
    expect(await saveTerminalOutput(src, 't1')).toBe(true)
    expect(pm().saveTextFile).toHaveBeenCalledWith(expect.stringMatching(/^terminal-output-\d{8}-\d{6}\.txt$/), 'a\nb\nAKIAIOSFODNN7EXAMPLE')
    const t = toasts()[0]!
    expect(t.title).toBe('Saved terminal output')
    expect(t.description).toContain('/Users/r/Desktop/terminal-output-')
    expect(t.description).toContain('3 lines')
    expect(t.description).toContain(TERMINAL_COPY.secretNotice)
  })
  it('a cancelled dialog says nothing; a failed write says why', async () => {
    vi.mocked(pm().saveTextFile).mockResolvedValueOnce({ ok: false, canceled: true })
    expect(await saveTerminalOutput(source('x'), 't1')).toBe(false)
    expect(toasts()).toHaveLength(0)
    vi.mocked(pm().saveTextFile).mockResolvedValueOnce({ ok: false, message: 'EACCES' })
    expect(await saveTerminalOutput(source('x'), 't1')).toBe(false)
    expect(toasts()[0]).toMatchObject({ title: "Couldn't save the terminal output", description: 'That file or folder is not allowed for this app.', tone: 'error' }) // ticket 1350: plain words, never the code
  })
})
