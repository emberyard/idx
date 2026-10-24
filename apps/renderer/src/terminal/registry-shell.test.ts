// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'
import { PASTE_END, PASTE_START } from './shell-payload.js'
import { TerminalRegistry, type FitLike, type XtermLike } from './terminal-registry.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

/** IDX-541: Run / Paste into a terminal: what reaches the PTY, and the wait for a new shell's first prompt. */
function setup(o: { bracketed?: boolean; replay?: string } = {}) {
  const writes: string[] = []
  const listeners: Array<(e: TerminalStreamEvent) => void> = []
  const modes = { mouseTrackingMode: 'none', bracketedPasteMode: o.bracketed ?? false }
  let element: HTMLElement | undefined
  const term = {
    cols: 30, rows: 8, get element() { return element }, open(p: HTMLElement) { element = document.createElement('div'); p.appendChild(element) },
    write() {}, onData: () => ({ dispose() {} }), refresh() {}, clearTextureAtlas() {}, dispose() {}, loadAddon() {}, options: { scrollback: 100 }, modes,
  } as unknown as XtermLike
  const fit: FitLike = { proposeDimensions: () => ({ cols: 30, rows: 8 }), fit: () => {} }
  const transport: TerminalTransport = {
    async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> { const r = o.replay ?? ''; return { terminalId: p.terminalId ?? 'x', replay: r, replayEnd: r.length, cols: p.cols, rows: p.rows, reattached: false } },
    write: (_id, d) => { writes.push(d) }, resize() {}, close() {}, async rerun() {}, onEvent: (_id, cb) => { listeners.push(cb); return () => {} },
  }
  const reg = new TerminalRegistry({ transport, createTerminal: () => ({ term, fit }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {} })
  const attach = async (): Promise<void> => { await reg.attach(document.body.appendChild(document.createElement('div')), { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 30, rows: 8 }) }
  return { reg, writes, modes, attach, emit: (data: string, offset = 0) => { for (const l of listeners) l({ type: 'data', offset, data }) } }
}

describe('IDX-541 registry.sendShell', () => {
  it('Run types the line and presses Return; Paste leaves it at the prompt', async () => {
    const t = setup(); await t.attach()
    expect(t.reg.sendShell('t1', 'echo ok', true)).toBe('sent')
    expect(t.reg.sendShell('t1', 'echo ok', false)).toBe('sent')
    expect(t.writes).toEqual(['echo ok\r', 'echo ok'])
  })
  it('several lines are one bracketed paste when the shell asked for it', async () => {
    const t = setup({ bracketed: true }); await t.attach()
    expect(t.reg.sendShell('t1', 'cd a\nls', true)).toBe('sent')
    expect(t.writes).toEqual([`${PASTE_START}cd a\nls${PASTE_END}\r`])
  })
  it('several lines into a shell that did not ask for it send nothing', async () => {
    const t = setup({ bracketed: false }); await t.attach()
    expect(t.reg.sendShell('t1', 'cd a\nls', true)).toBe('no-bracketed')
    expect(t.writes).toEqual([])
  })
  it('a terminal that is not open here, or an empty text, sends nothing', async () => {
    const t = setup(); await t.attach()
    expect(t.reg.sendShell('nope', 'ls', true)).toBe('no-shell')
    expect(t.reg.sendShell('t1', '  ', true)).toBe('no-shell')
    expect(t.writes).toEqual([])
  })
})

describe('IDX-541 registry.whenReady', () => {
  it('waits for the tab to mount and its shell to print something', async () => {
    const t = setup()
    const ready = t.reg.whenReady('t1', 3000)
    await new Promise((r) => setTimeout(r, 120))
    await t.attach() // mounted, but nothing printed yet
    let done = false
    void ready.then(() => { done = true })
    await new Promise((r) => setTimeout(r, 150))
    expect(done).toBe(false)
    t.emit('% ')
    expect(await ready).toBe(true)
  })
  it('a tab restored with output (or a reattached shell) is ready at once', async () => {
    const t = setup({ replay: 'last login\r\n% ' }); await t.attach()
    expect(await t.reg.whenReady('t1', 200)).toBe(true)
  })
  it('gives up after the time and says no', async () => {
    const t = setup(); await t.attach()
    const t0 = Date.now()
    expect(await t.reg.whenReady('t1', 150)).toBe(false)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140)
    expect(await t.reg.whenReady('missing', 60)).toBe(false)
  })
})
void vi
