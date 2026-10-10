// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fontsReady, resetFontsGateForTests } from './fonts-gate.js'
import { createRendererLoader, type WebglLike } from './renderer-addon.js'
import { readTerminalAppearance } from './xterm-appearance.js'

beforeEach(() => resetFontsGateForTests())

describe('fontsReady', () => {
  it('waits for document.fonts.ready', async () => {
    let done = false
    let release: () => void = () => {}
    const ready = new Promise<void>((r) => { release = r })
    const p = fontsReady(10_000, { fonts: { ready } }).then(() => { done = true })
    await Promise.resolve(); expect(done).toBe(false)
    release(); await p; expect(done).toBe(true)
  })
  it('never blocks longer than the timeout', async () => {
    vi.useFakeTimers()
    const p = fontsReady(2000, { fonts: { ready: new Promise(() => {}) } })
    vi.advanceTimersByTime(2000); await expect(p).resolves.toBeUndefined()
    vi.useRealTimers()
  })
})

class FakeWebgl implements WebglLike {
  lost: (() => void) | undefined; disposed = false
  onContextLoss(cb: () => void): void { this.lost = cb }
  dispose(): void { this.disposed = true }
}
const host = () => ({ loaded: [] as unknown[], refreshed: 0, rows: 24, loadAddon(a: never) { this.loaded.push(a) }, refresh() { this.refreshed++ } })

describe('createRendererLoader', () => {
  it('uses WebGL under the context budget, DOM above it', () => {
    const load = createRendererLoader({ maxWebgl: 1, make: () => new FakeWebgl() })
    expect(load(host()).mode).toBe('webgl')
    expect(load(host()).mode).toBe('dom')
  })
  it('falls back to DOM when WebGL throws', () => {
    const load = createRendererLoader({ maxWebgl: 8, make: () => { throw new Error('no webgl2') } })
    expect(load(host()).mode).toBe('dom')
  })
  it('context loss disposes the addon (xterm reverts to DOM), frees the slot and repaints', () => {
    const gl = new FakeWebgl(); const h = host()
    let made = 0
    const load = createRendererLoader({ maxWebgl: 1, make: () => (made++ === 0 ? gl : new FakeWebgl()) })
    load(h); gl.lost?.()
    expect(gl.disposed).toBe(true); expect(h.refreshed).toBe(1)
    expect(load(host()).mode).toBe('webgl')
  })
  it('release frees the slot', () => {
    const load = createRendererLoader({ maxWebgl: 1, make: () => new FakeWebgl() })
    load(host()).release()
    expect(load(host()).mode).toBe('webgl')
  })
})

describe('readTerminalAppearance', () => {
  it('maps tokens to an xterm theme with fallbacks, no literals', () => {
    const vars: Record<string, string> = { '--background': '#0a0a0a', '--foreground': '#f5f5f5', '--error': 'red-token', '--font-mono': 'ui-monospace, Menlo', '--text-code': '13px' }
    const a = readTerminalAppearance((n) => vars[n] ?? '')
    expect(a.theme).toMatchObject({ background: '#0a0a0a', foreground: '#f5f5f5', cursor: '#f5f5f5', red: 'red-token' })
    expect(a.theme.green).toBeUndefined()
    expect(a.fontFamily).toBe('ui-monospace, Menlo')
    expect(a.fontSize).toBe(13)
  })
})
