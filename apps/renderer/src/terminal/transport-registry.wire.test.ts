// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRpcClient, decodeFrame, encodeNotification, encodeResult, type WebSocketLike } from '@idx/protocol/rpc'
import { TerminalRegistry, type FitLike, type XtermLike } from './terminal-registry.js'
import { createRpcTransport } from './transport.js'

/** A socket whose far end is a scripted host speaking the real JSON-RPC wire. */
class FakeHostSocket implements WebSocketLike {
  readonly readyState = 1
  readonly requests: Array<{ method: string; params: Record<string, unknown> }> = []
  readonly #listeners = new Map<string, Array<(e: unknown) => void>>()
  addEventListener(type: string, l: (e: unknown) => void): void { this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), l]) }
  close(): void {}
  send(raw: string): void {
    const d = decodeFrame(raw)
    if (d?.kind !== 'request') return
    const params = (d.frame.params ?? {}) as Record<string, unknown>
    this.requests.push({ method: d.frame.method, params })
    const result = d.frame.method === 'terminal.open'
      ? { terminalId: params.terminalId, replay: '', replayEnd: 0, cols: params.cols, rows: params.rows, reattached: false }
      : { ok: true }
    queueMicrotask(() => this.deliver(encodeResult(d.frame.id, result)))
  }
  /** Host → client frame (result or broadcast). */
  deliver(frame: string): void { for (const l of this.#listeners.get('message') ?? []) l({ data: frame }) }
}

class Term implements XtermLike {
  cols = 80; rows = 24; element: HTMLElement | undefined; options = {}
  open(p: HTMLElement): void { const el = document.createElement('div'); p.appendChild(el); this.element = el }
  write(): void {}
  onData() { return { dispose: () => {} } }
  refresh(): void {}
  clearTextureAtlas(): void {}
  dispose(): void {}
  loadAddon(): void {}
}

describe('real createRpcTransport → registry (terminal.resized over the wire)', () => {
  it('a host terminal.resized broadcast updates the host-known size, so the next focus refit resizes the PTY', async () => {
    const socket = new FakeHostSocket()
    const term = new Term()
    const fit: FitLike = { proposeDimensions: () => ({ cols: 120, rows: 40 }), fit: () => { term.cols = 120; term.rows = 40 } }
    const reg = new TerminalRegistry({
      transport: createRpcTransport(createRpcClient(socket)),
      createTerminal: () => ({ term, fit }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {},
    })
    const box = document.createElement('div'); document.body.appendChild(box)
    await reg.attach(box, { terminalId: 't1', projectId: 'p', cwd: '/proj', cols: 80, rows: 24 })
    const resizes = () => socket.requests.filter((r) => r.method === 'terminal.resize').map((r) => r.params)
    expect(resizes()).toEqual([]) // opened at 120x40, nothing to sync
    // Another window resized the PTY: the host broadcasts the new size to everyone.
    socket.deliver(encodeNotification('terminal.resized', { terminalId: 't1', cols: 100, rows: 30 }))
    reg.fitAndSync('t1') // this window regains focus
    await vi.waitFor(() => expect(resizes()).toEqual([{ terminalId: 't1', cols: 120, rows: 40 }]))
  })
})
