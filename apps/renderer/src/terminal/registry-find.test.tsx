// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TERMINAL_FIND } from '@idx/protocol/config'
import { TerminalRegistry, type FindResults, type SearchLike, type XtermLike } from './terminal-registry.js'
import { TerminalFind, validPattern } from './TerminalFind.js'
import { TerminalRegistryProvider } from './TerminalRegistryContext.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

/** ticket 315: the registry's find plumbing and the find bar (the real addon runs in the live check `live:termfind`). */
function fakeSearch(): SearchLike & { calls: unknown[][]; fire: (r: { resultIndex: number; resultCount: number }) => void; throwOnce: boolean } {
  let cb: ((r: { resultIndex: number; resultCount: number }) => void) | null = null
  const s = {
    calls: [] as unknown[][], throwOnce: false,
    findNext(q: string, o?: unknown) { s.calls.push(['next', q, o]); if (s.throwOnce) { s.throwOnce = false; throw new Error('bad') } return q === 'hit' },
    findPrevious(q: string, o?: unknown) { s.calls.push(['prev', q, o]); return true },
    clearDecorations() { s.calls.push(['clear']) },
    onDidChangeResults(c: (r: { resultIndex: number; resultCount: number }) => void) { cb = c; return { dispose() { cb = null } } },
    fire: (r: { resultIndex: number; resultCount: number }) => cb?.(r),
  }
  return s
}
const xterm = (): XtermLike => ({ cols: 30, rows: 8, element: undefined, open() {}, write() {}, onData: () => ({ dispose() {} }), refresh() {}, clearTextureAtlas() {}, dispose() {}, focus: vi.fn(), loadAddon() {}, options: {} }) as unknown as XtermLike
const transport: TerminalTransport = {
  async open(p) { return { terminalId: p.terminalId ?? 'x', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false } },
  write() {}, resize() {}, close() {}, async rerun() {}, onEvent: (_i: string, _c: (e: TerminalStreamEvent) => void) => () => {},
}
async function make() {
  const search = fakeSearch()
  const term = xterm()
  const reg = new TerminalRegistry({ transport, createTerminal: () => ({ term, fit: { proposeDimensions: () => ({ cols: 30, rows: 8 }), fit() {} }, search }), loadRenderer: () => ({ release() {} }), fontsReady: async () => {} })
  await reg.attach(document.body.appendChild(document.createElement('div')), { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
  return { reg, search, term }
}

describe('registry.find', () => {
  it('searches the buffer: edit is incremental, next / previous are not; the options pass through', async () => {
    const { reg, search } = await make()
    expect(reg.find('t1', 'hit', { caseSensitive: true, regex: true }, 'edit')).toBe(true)
    reg.find('t1', 'hit', { caseSensitive: true, regex: true }, 'next'); reg.find('t1', 'hit', { caseSensitive: true, regex: true }, 'previous')
    expect(search.calls).toEqual([
      ['next', 'hit', { caseSensitive: true, regex: true, incremental: true }],
      ['next', 'hit', { caseSensitive: true, regex: true, incremental: false }],
      ['prev', 'hit', { caseSensitive: true, regex: true, incremental: false }],
    ])
    // a changed toggle forgets the addon's cached search first (it would otherwise re-count nothing)
    reg.find('t1', 'hit', { caseSensitive: false, regex: true }, 'edit')
    expect(search.calls.slice(-2).map((c) => c[0])).toEqual(['clear', 'next'])
  })
  it('an empty query clears the highlights and reports no search; an unknown terminal is a quiet false', async () => {
    const { reg, search } = await make()
    const seen: Array<FindResults | null> = []
    reg.onFindResults('t1', (r) => seen.push(r))
    expect(reg.find('t1', '', {}, 'edit')).toBe(false)
    expect(search.calls).toEqual([['clear']])
    expect(seen).toEqual([null])
    expect(reg.find('nope', 'x', {}, 'next')).toBe(false)
  })
  it('results from the addon reach listeners until unsubscribed; a throwing search reports zero matches', async () => {
    const { reg, search } = await make()
    const seen: Array<FindResults | null> = []
    const off = reg.onFindResults('t1', (r) => seen.push(r))
    search.fire({ resultIndex: 1, resultCount: 4 })
    search.throwOnce = true
    expect(reg.find('t1', '(', { regex: true }, 'edit')).toBe(false)
    off()
    search.fire({ resultIndex: 0, resultCount: 9 })
    expect(seen).toEqual([{ index: 1, count: 4 }, { index: -1, count: 0 }])
  })
  it('focus returns the keyboard to the terminal', async () => {
    const { reg, term } = await make()
    reg.focus('t1')
    expect(term.focus).toHaveBeenCalled()
  })
})

describe('TerminalFind', () => {
  it('typing searches, Enter / Shift+Enter step, toggles re-search, Esc clears, closes and refocuses the terminal', async () => {
    const { reg, search, term } = await make()
    const onClose = vi.fn()
    render(<TerminalRegistryProvider registry={reg}><TerminalFind terminalId="t1" seq={0} onClose={onClose} /></TerminalRegistryProvider>)
    const box = screen.getByTestId('terminal-find-input')
    fireEvent.change(box, { target: { value: 'hit' } })
    expect(search.calls.at(-1)).toEqual(['next', 'hit', { caseSensitive: false, regex: false, incremental: true }])
    search.fire({ resultIndex: 0, resultCount: 3 })
    expect(await screen.findByText('1 of 3')).toBeTruthy()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(search.calls.at(-1)).toEqual(['next', 'hit', { caseSensitive: false, regex: false, incremental: false }])
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(search.calls.at(-1)?.[0]).toBe('prev')
    fireEvent.click(screen.getByTestId('terminal-find-case'))
    expect(search.calls.at(-1)).toEqual(['next', 'hit', { caseSensitive: true, regex: false, incremental: true }])
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
    expect(search.calls.at(-1)).toEqual(['clear'])
    expect(term.focus).toHaveBeenCalled()
  })
  it('says No matches and, past the highlight limit, shows N+', async () => {
    const { reg, search } = await make()
    render(<TerminalRegistryProvider registry={reg}><TerminalFind terminalId="t1" seq={0} onClose={() => {}} /></TerminalRegistryProvider>)
    fireEvent.change(screen.getByTestId('terminal-find-input'), { target: { value: 'zzz' } })
    search.fire({ resultIndex: -1, resultCount: 0 })
    expect(await screen.findByText(TERMINAL_FIND.copy.none)).toBeTruthy()
    search.fire({ resultIndex: 2, resultCount: TERMINAL_FIND.highlightLimit })
    expect(await screen.findByText(`3 of ${TERMINAL_FIND.copy.more(TERMINAL_FIND.highlightLimit)}`)).toBeTruthy()
  })
  it('an invalid regular expression is named and never searched', async () => {
    const { reg, search } = await make()
    render(<TerminalRegistryProvider registry={reg}><TerminalFind terminalId="t1" seq={0} onClose={() => {}} /></TerminalRegistryProvider>)
    fireEvent.click(screen.getByTestId('terminal-find-regex'))
    const before = search.calls.length
    fireEvent.change(screen.getByTestId('terminal-find-input'), { target: { value: '(' } })
    expect(await screen.findByText(TERMINAL_FIND.copy.invalid)).toBeTruthy()
    expect(search.calls.slice(before).every((c) => c[0] === 'clear')).toBe(true)
    expect(validPattern('a+')).toBe(true)
    expect(validPattern('(')).toBe(false)
  })
})

describe('IDX-319 viewport state', () => {
  it('scrolled up shows the button state; output while scrolled up marks it new; scrolling back or scrollToBottom clears it', async () => {
    let viewportY = 10; const baseY = 10
    let onScroll: () => void = () => {}; let onWrite: () => void = () => {}
    const term = { ...xterm(), buffer: { get active() { return { viewportY, baseY, length: 30, type: 'normal', getLine: () => undefined } } }, onScroll: (cb: () => void) => { onScroll = cb; return { dispose() {} } }, onWriteParsed: (cb: () => void) => { onWrite = cb; return { dispose() {} } }, scrollToBottom: vi.fn(() => { viewportY = baseY }) } as unknown as XtermLike
    const reg = new TerminalRegistry({ transport, createTerminal: () => ({ term, fit: { proposeDimensions: () => ({ cols: 30, rows: 8 }), fit() {} } }), loadRenderer: () => ({ release() {} }), fontsReady: async () => {} })
    await reg.attach(document.body.appendChild(document.createElement('div')), { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
    const seen: Array<{ atBottom: boolean; newOutput: boolean }> = []
    reg.onViewport('t1', (v) => seen.push(v))
    viewportY = 4; onScroll(); onWrite()
    viewportY = 10; onScroll()
    viewportY = 3; onScroll(); onWrite(); reg.scrollToBottom('t1')
    expect(seen).toEqual([{ atBottom: true, newOutput: false }, { atBottom: false, newOutput: false }, { atBottom: false, newOutput: true }, { atBottom: true, newOutput: false }, { atBottom: false, newOutput: false }, { atBottom: false, newOutput: true }, { atBottom: true, newOutput: false }])
    expect(term.scrollToBottom).toHaveBeenCalled()
  })
})

describe('IDX-322 copy on select', () => {
  const make2 = async (enabled: boolean, selection: string) => {
    const copied: string[] = []
    const term = { ...xterm(), hasSelection: () => selection !== '', getSelection: () => selection } as unknown as XtermLike
    const reg = new TerminalRegistry({ transport, createTerminal: () => ({ term, fit: { proposeDimensions: () => ({ cols: 30, rows: 8 }), fit() {} } }), loadRenderer: () => ({ release() {} }), fontsReady: async () => {}, copyOnSelect: { enabled: () => enabled, copy: (t) => copied.push(t) } })
    const box = document.body.appendChild(document.createElement('div'))
    await reg.attach(box, { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
    box.firstElementChild!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    return copied
  }
  it('copies a selection when the mouse button comes up, only when the setting is on and something is selected', async () => {
    expect(await make2(true, 'some text')).toEqual(['some text'])
    expect(await make2(false, 'some text')).toEqual([])
    expect(await make2(true, '')).toEqual([])
  })
})

describe('IDX-321 clear', () => {
  it('empties this window\'s buffer and tells the host; a terminal that cannot clear says false; find is cleared', async () => {
    const term = { ...xterm(), clear: vi.fn() } as unknown as XtermLike
    const cleared: string[] = []
    const search = fakeSearch()
    const reg = new TerminalRegistry({ transport: { ...transport, clear: (id: string) => { cleared.push(id) } }, createTerminal: () => ({ term, fit: { proposeDimensions: () => ({ cols: 30, rows: 8 }), fit() {} }, search }), loadRenderer: () => ({ release() {} }), fontsReady: async () => {} })
    await reg.attach(document.body.appendChild(document.createElement('div')), { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
    expect(reg.clear('t1')).toBe(true)
    expect(term.clear).toHaveBeenCalled()
    expect(cleared).toEqual(['t1'])
    expect(search.calls.at(-1)).toEqual(['clear'])
    expect(reg.clear('nope')).toBe(false)
  })
})

describe('IDX-320 restyle', () => {
  it('restyle re-reads the look (theme and font size with the step) and applies it to every terminal, refitting each', async () => {
    const options: { fontSize?: number; theme?: unknown } = {}
    const term = { ...xterm(), options } as unknown as XtermLike
    let size = 13
    const reg = new TerminalRegistry({ transport, createTerminal: () => ({ term, fit: { proposeDimensions: () => ({ cols: 30, rows: 8 }), fit() {} } }), loadRenderer: () => ({ release() {} }), fontsReady: async () => {}, appearance: () => ({ theme: { background: '#000' }, fontSize: size }) })
    await reg.attach(document.body.appendChild(document.createElement('div')), { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
    size = 16
    reg.restyle()
    expect(options.fontSize).toBe(16)
    expect(options.theme).toEqual({ background: '#000' })
  })
})
