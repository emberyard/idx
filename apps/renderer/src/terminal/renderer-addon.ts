export interface WebglLike { onContextLoss(cb: () => void): unknown; dispose(): void }
export interface AddonHost { loadAddon(a: never): void; refresh(start: number, end: number): void; readonly rows: number }
export interface RendererHandle {
  readonly mode: 'webgl' | 'dom'
  release(): void
  /**
   * ticket 462: throws the WebGL renderer away (its context and glyph atlas) and starts a new one, falling back to DOM when WebGL
   * is unavailable or over budget. The only repair that does not depend on xterm's clearTextureAtlas(), which returns without
   * doing anything in some atlas states (xterm.js issue 6238, present in addon-webgl 0.19.0).
   */
  rebuild(): void
  /** True when the browser says the WebGL context is gone (or suspect), so the screen cannot be trusted until `rebuild()`. */
  lost(): boolean
  /** How many times the renderer was rebuilt (manual, triggered or after a context loss). */
  readonly rebuilds: number
}

export interface RendererLoaderOptions {
  maxWebgl: number
  make: () => WebglLike
  /** Asks the page whether this terminal's WebGL context is lost (`gl.isContextLost()`); absent = never suspect. */
  probe?: ((term: AddonHost) => boolean) | undefined
  now?: (() => number) | undefined
  /** After a context-loss event: rebuild at most `maxAutoRebuilds` times per `autoRebuildWindowMs`, then stay on DOM. */
  maxAutoRebuilds: number
  autoRebuildWindowMs: number
}

/**
 * WebGL with DOM fallback. No canvas addon (unsupported on xterm 6). The per-loader budget keeps us under
 * Chrome's ~16 live WebGL contexts, past which the oldest is evicted. A lost context is rebuilt (ticket 462), within a cap.
 */
export function createRendererLoader(o: RendererLoaderOptions): (term: AddonHost) => RendererHandle {
  let active = 0
  const now = o.now ?? Date.now
  const maxAuto = o.maxAutoRebuilds
  const windowMs = o.autoRebuildWindowMs
  return (term) => {
    let addon: WebglLike | null = null
    let released = false
    let rebuilds = 0
    const autoAt: number[] = []
    const stop = (): void => {
      const a = addon
      if (!a) return
      addon = null
      active--
      try { a.dispose() } catch { /* already gone */ } // xterm reverts to its DOM renderer
    }
    const start = (): void => {
      if (released || addon || active >= o.maxWebgl) return
      let a: WebglLike
      try {
        a = o.make()
        term.loadAddon(a as never)
      } catch {
        return
      }
      addon = a
      active++
      a.onContextLoss(() => {
        if (addon !== a) return
        stop()
        const t = now()
        while (autoAt.length > 0 && t - autoAt[0]! > windowMs) autoAt.shift()
        if (!released && autoAt.length < maxAuto) { autoAt.push(t); rebuilds++; start() } // else: DOM for this terminal
        term.refresh(0, term.rows - 1)
      })
    }
    start()
    return {
      get mode() { return addon ? 'webgl' : 'dom' },
      get rebuilds() { return rebuilds },
      release: () => { released = true; stop() },
      rebuild: () => {
        if (released) return
        stop()
        rebuilds++
        start()
        term.refresh(0, term.rows - 1)
      },
      lost: () => addon !== null && (o.probe?.(term) ?? false),
    }
  }
}

/** ticket 462: is the WebGL context behind this terminal's canvas lost? (getContext returns the context a canvas already has.) */
export function webglContextLost(el: HTMLElement | undefined): boolean {
  if (!el) return false
  for (const c of Array.from(el.querySelectorAll('canvas'))) {
    try {
      const gl = c.getContext('webgl2')
      if (gl && gl.isContextLost()) return true
    } catch { /* not a WebGL canvas */ }
  }
  return false
}
