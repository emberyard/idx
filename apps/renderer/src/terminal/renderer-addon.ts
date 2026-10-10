export interface WebglLike { onContextLoss(cb: () => void): unknown; dispose(): void }
export interface AddonHost { loadAddon(a: never): void; refresh(start: number, end: number): void; readonly rows: number }
export interface RendererHandle { mode: 'webgl' | 'dom'; release(): void }

/**
 * WebGL with DOM fallback. No canvas addon (unsupported on xterm 6). The per-loader budget keeps us under
 * Chrome's ~16 live WebGL contexts, past which the oldest is evicted.
 */
export function createRendererLoader(o: { maxWebgl: number; make: () => WebglLike }): (term: AddonHost) => RendererHandle {
  let active = 0
  return (term) => {
    if (active >= o.maxWebgl) return { mode: 'dom', release: () => {} }
    let addon: WebglLike
    try {
      addon = o.make()
      term.loadAddon(addon as never)
    } catch {
      return { mode: 'dom', release: () => {} }
    }
    active++
    let held = true
    const free = (): void => { if (held) { held = false; active-- } }
    addon.onContextLoss(() => {
      addon.dispose() // xterm reverts to its DOM renderer; stays DOM for this terminal
      free()
      term.refresh(0, term.rows - 1)
    })
    return { mode: 'webgl', release: () => { if (held) { free(); addon.dispose() } } }
  }
}
