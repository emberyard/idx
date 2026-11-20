// @vitest-environment jsdom
import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'
import { selectAllHandler, TerminalRegistry, type FitLike, type XtermLike } from './terminal-registry.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

/** A real xterm buffer behind the registry's XtermLike (never opened on screen: jsdom has no canvas). */
function realTerm(cols = 30, rows = 8, scrollback = 200): { x: Terminal; like: XtermLike } {
  const x = new Terminal({ cols, rows, scrollback, allowProposedApi: true })
  let element: HTMLElement | undefined
  let selected = false // an unopened xterm has no selection service: the double selects the whole buffer, as selectAll does
  const like = {
    get cols() { return x.cols }, get rows() { return x.rows }, get element() { return element },
    open(p: HTMLElement) { element = document.createElement('div'); p.appendChild(element) },
    write: (d: string) => x.write(d), onData: (cb: (d: string) => void) => x.onData(cb), refresh() {}, clearTextureAtlas() {}, dispose: () => x.dispose(), loadAddon() {},
    options: { scrollback }, attachCustomKeyEventHandler: (h: (e: KeyboardEvent) => boolean) => x.attachCustomKeyEventHandler(h),
    get buffer() { return x.buffer }, hasSelection: () => selected, getSelection: () => (selected ? x.buffer.active.getLine(0) ? Array.from({ length: x.buffer.active.length }, (_, i) => x.buffer.active.getLine(i)?.translateToString(true) ?? '').join('\n') : '' : ''), selectAll: () => { selected = true }, get modes() { return x.modes },
  } as unknown as XtermLike
  return { x, like }
}
const fit = (): FitLike => ({ proposeDimensions: () => ({ cols: 30, rows: 8 }), fit: () => {} })
const transport = (replay: string): TerminalTransport => ({
  async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> { return { terminalId: p.terminalId ?? 'x', replay, replayEnd: replay.length, cols: p.cols, rows: p.rows, reattached: false } },
  write() {}, resize() {}, close() {}, async rerun() {}, onEvent: (_id: string, _cb: (e: TerminalStreamEvent) => void) => () => {},
})
const flush = (t: Terminal): Promise<void> => new Promise((r) => { t.write('', r) })

async function attached(replay: string, terms: Array<ReturnType<typeof realTerm>> = []): Promise<{ reg: TerminalRegistry; t: ReturnType<typeof realTerm>; box: HTMLElement }> {
  const t = realTerm()
  terms.push(t)
  const reg = new TerminalRegistry({ transport: transport(replay), createTerminal: () => ({ term: t.like, fit: fit() }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {} })
  const box = document.createElement('div'); document.body.appendChild(box)
  await reg.attach(box, { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
  await flush(t.x)
  return { reg, t, box }
}

describe('IDX-304 registry.readText', () => {
  it('a long coloured, boxed, wrapped output reads back as the expected plain text', async () => {
    const out = '\x1b[1;34mBuild\x1b[0m \x1b[32mok\x1b[0m\r\n┌────┬────┐\r\n│ ab │ cd │\r\n└────┴────┘\r\n' + 'word '.repeat(14) + '\r\n\x1b[31mfail\x1b[0m\r\n'
    const { reg } = await attached(out)
    const all = await reg.readText('t1', { kind: 'scrollback' })
    expect(all?.text).toBe(['Build ok', '┌────┬────┐', '│ ab │ cd │', '└────┴────┘', 'word '.repeat(14).trimEnd(), 'fail'].join('\n'))
    expect(all?.lines).toBe(6)
    expect((await reg.readText('t1', { kind: 'lastLines', count: 2 }))?.text).toBe(`${'word '.repeat(14).trimEnd()}\nfail`)
    expect(await reg.readText('nope', { kind: 'scrollback' })).toBeNull()
  })

  it('knows when the scrollback was full (older lines already dropped)', async () => {
    const t = realTerm(30, 8, 20)
    const reg = new TerminalRegistry({ transport: transport(Array.from({ length: 60 }, (_, i) => `row ${i}`).join('\r\n') + '\r\n'), createTerminal: () => ({ term: t.like, fit: fit() }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {} })
    await reg.attach(document.body.appendChild(document.createElement('div')), { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 })
    await flush(t.x)
    const r = await reg.readText('t1', { kind: 'scrollback' })
    expect(r).toMatchObject({ capped: true, scrollbackLimit: 20 })
    expect(r?.text.startsWith('row 3')).toBe(true) // the first rows are gone
  })

  it('a full-screen program: the scrollback is the shell history then the program screen; the screen scope is the program alone', async () => {
    const out = 'before 1\r\nbefore 2\r\n\x1b[?1049h\x1b[2J\x1b[H\x1b[7mTUI header\x1b[0m\r\nbody line\x1b[5;1Hfooter'
    const { reg } = await attached(out)
    const all = await reg.readText('t1', { kind: 'scrollback' })
    expect(all).toMatchObject({ alt: true })
    expect(all?.text).toBe('before 1\nbefore 2\nTUI header\nbody line\n\n\n\nfooter'.replace(/\n\n\n\nfooter/, '\n\n\nfooter').replace('\n\nfooter', '\n\nfooter'))
    const screen = await reg.readText('t1', { kind: 'screen' })
    expect(screen?.text).toBe('TUI header\nbody line\n\n\nfooter')
    expect((await reg.readText('t1', { kind: 'lastLines', count: 3 }))?.text.split('\n')).toHaveLength(3)
  })

  it('the selection is what xterm selected; select all selects the whole scrollback; front() follows the last attach', async () => {
    const { reg } = await attached('alpha\r\nbeta\r\ngamma\r\n')
    expect(reg.hasSelection('t1')).toBe(false)
    expect((await reg.readText('t1', { kind: 'selection' }))?.text).toBe('')
    expect(reg.selectAll('t1')).toBe(true)
    expect(reg.hasSelection('t1')).toBe(true)
    expect((await reg.readText('t1', { kind: 'selection' }))?.text).toBe('alpha\nbeta\ngamma')
    expect(reg.front()).toBe('t1')
  })

  it('mouseCaptured is true only while the program asked for mouse reports', async () => {
    const { reg, t } = await attached('')
    expect(reg.mouseCaptured('t1')).toBe(false)
    t.x.write('\x1b[?1000h'); await flush(t.x)
    expect(reg.mouseCaptured('t1')).toBe(true)
    t.x.write('\x1b[?1000l'); await flush(t.x)
    expect(reg.mouseCaptured('t1')).toBe(false)
  })
})

describe('IDX-304 ⌘A', () => {
  const key = (o: Partial<KeyboardEvent>) => ({ key: 'a', type: 'keydown', metaKey: true, shiftKey: false, ctrlKey: false, altKey: false, defaultPrevented: false, preventDefault() { (this as { defaultPrevented: boolean }).defaultPrevented = true }, ...o }) as KeyboardEvent
  it('⌘A selects all and is not sent to the program; other combos are untouched', () => {
    let n = 0
    const h = selectAllHandler(() => n++)
    const down = key({})
    expect(h(down)).toBe(false)
    expect(n).toBe(1)
    // ticket 1247: the menu's native Select All must not also act on the terminal's hidden input.
    expect(down.defaultPrevented).toBe(true)
    const shell = key({ ctrlKey: true, metaKey: false })
    h(shell)
    expect(shell.defaultPrevented).toBe(false)
    expect(h(key({ type: 'keyup' }))).toBe(false)
    expect(n).toBe(1)
    expect(h(key({ ctrlKey: true, metaKey: false }))).toBe(true) // ⌃A is the shell's beginning-of-line
    expect(h(key({ shiftKey: true }))).toBe(true)
    expect(h(key({ key: 'c' }))).toBe(true)
    expect(n).toBe(1)
  })
})
