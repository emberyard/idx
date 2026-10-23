// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fontsReady, resetFontsGateForTests } from './fonts-gate.js'
import { createRendererLoader, type WebglLike } from './renderer-addon.js'
import { ANSI_NAMES, ansiVar } from '@idx/tokens'
import { readTerminalAppearance, TERMINAL_TOKEN_VARS } from './xterm-appearance.js'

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
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 1, make: () => new FakeWebgl() })
    expect(load(host()).mode).toBe('webgl')
    expect(load(host()).mode).toBe('dom')
  })
  it('falls back to DOM when WebGL throws', () => {
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 8, make: () => { throw new Error('no webgl2') } })
    expect(load(host()).mode).toBe('dom')
  })
  it('context loss disposes the addon (xterm reverts to DOM), then builds a new one and repaints (IDX-462)', () => {
    const gl = new FakeWebgl(); const h = host()
    let made = 0
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 1, make: () => (made++ === 0 ? gl : new FakeWebgl()) })
    const r = load(h); gl.lost?.()
    expect(gl.disposed).toBe(true); expect(h.refreshed).toBe(1)
    expect(r.mode).toBe('webgl'); expect(r.rebuilds).toBe(1); expect(made).toBe(2)
    expect(load(host()).mode).toBe('dom') // the one slot is the rebuilt addon's
  })
  it('release frees the slot', () => {
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 1, make: () => new FakeWebgl() })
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
  it('reads the full ANSI 16 + cursor + selection from the token palette (IDX-11)', () => {
    const vars: Record<string, string> = {
      '--code-background': '#151411', '--code-foreground': '#e6e3dc', '--terminal-selection': 'rgba(255,255,255,0.2)',
      '--idx-ansi-red': '#e5696e', '--idx-ansi-bright-blue': '#9ab4ff', '--idx-ansi-black': '#33312d', '--error': 'ui-error',
    }
    const a = readTerminalAppearance((n) => vars[n] ?? '')
    expect(a.theme).toMatchObject({ background: '#151411', foreground: '#e6e3dc', cursor: '#e6e3dc',
      selectionBackground: 'rgba(255,255,255,0.2)', red: '#e5696e', brightBlue: '#9ab4ff', black: '#33312d' })
    for (const k of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed',
      'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite']) {
      expect(Object.keys(TERMINAL_TOKEN_VARS), k).toContain(k)
    }
    for (const n of ANSI_NAMES) expect(TERMINAL_TOKEN_VARS[n][0], n).toBe(ansiVar(n))
  })
})
