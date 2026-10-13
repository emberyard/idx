// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'
import { SHIFT_ENTER_SEQ, TerminalRegistry, shellEscapePath, shiftEnterHandler, type FitLike, type XtermLike } from './terminal-registry.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

class Term implements XtermLike {
  cols = 80; rows = 24; element: HTMLElement | undefined; options = {}
  keyHandler: ((e: KeyboardEvent) => boolean) | undefined
  open(p: HTMLElement): void { const el = document.createElement('div'); p.appendChild(el); this.element = el }
  write(): void {}
  onData() { return { dispose: () => {} } }
  refresh(): void {}
  clearTextureAtlas(): void {}
  dispose(): void {}
  loadAddon(): void {}
  attachCustomKeyEventHandler(h: (e: KeyboardEvent) => boolean): void { this.keyHandler = h }
}
const fit = (): FitLike => ({ proposeDimensions: () => ({ cols: 100, rows: 30 }), fit: () => {} })
class Transport implements TerminalTransport {
  writes: string[] = []
  async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> { return { terminalId: p.terminalId ?? 'x', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false } }
  write(_id: string, d: string): void { this.writes.push(d) }
  resize(): void {}
  close(): void {}
  async rerun(): Promise<void> {}
  onEvent(_id: string, _cb: (e: TerminalStreamEvent) => void) { return () => {} }
}

describe('ticket 115 terminal fidelity', () => {
  it('drop and Finder paths are escaped like iTerm (spaces, quotes, globs)', () => {
    expect(shellEscapePath("/Users/me/My Shots/it's (1).png")).toBe("/Users/me/My\\ Shots/it\\'s\\ \\(1\\).png")
    expect(shellEscapePath('/a/b.txt')).toBe('/a/b.txt')
  })

  it('Shift+Enter sends ESC CR (a newline in Claude Code) and nothing else; plain Enter is xterm\'s', () => {
    const sent: string[] = []
    const h = shiftEnterHandler((d) => sent.push(d))
    const key = (o: Partial<KeyboardEvent>) => ({ key: 'Enter', type: 'keydown', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o }) as KeyboardEvent
    expect(h(key({ shiftKey: true }))).toBe(false)
    expect(h(key({ shiftKey: true, type: 'keyup' }))).toBe(false)
    expect(h(key({}))).toBe(true)
    expect(h(key({ shiftKey: true, metaKey: true }))).toBe(true)
    expect(sent).toEqual([SHIFT_ENTER_SEQ])
  })

  it('a dropped file is typed as its escaped path; an image-only paste becomes the saved image path', async () => {
    const transport = new Transport()
    const term = new Term()
    const reg = new TerminalRegistry({
      transport, createTerminal: () => ({ term, fit: fit() }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {},
      files: { pathForFile: (f) => `/drop/${f.name}`, saveClipboardImage: async () => '/data/screenshots/a b.png' },
    })
    const box = document.createElement('div'); document.body.appendChild(box)
    await reg.attach(box, { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 80, rows: 24 })
    const root = box.firstElementChild as HTMLElement
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent
    Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [new File(['x'], 'shot 1.png')] } })
    root.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => '', items: [{ kind: 'file', type: 'image/png' }] } })
    root.dispatchEvent(paste)
    await new Promise((r) => setTimeout(r, 0))
    expect(transport.writes).toEqual(['/drop/shot\\ 1.png ', '/data/screenshots/a\\ b.png '])
    term.keyHandler?.({ key: 'Enter', type: 'keydown', shiftKey: true, metaKey: false, ctrlKey: false, altKey: false } as KeyboardEvent)
    expect(transport.writes.at(-1)).toBe(SHIFT_ENTER_SEQ)
  })
})
