import type { RecoverReason } from './terminal-registry.js'

/** What the triggers repaint; the registry implements it. */
export interface Recoverable { recoverVisible(reason: RecoverReason, rebuild?: boolean): number }

export interface RecoveryConfig { settleMs: number; heartbeatMs: number; wakeGapMs: number }

/** The browser pieces the triggers listen to; tests pass fakes. */
export interface TriggerEnv {
  win: Pick<Window, 'addEventListener' | 'removeEventListener' | 'matchMedia'> & { devicePixelRatio: number }
  doc: Pick<Document, 'addEventListener' | 'removeEventListener'> & { visibilityState: DocumentVisibilityState }
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(t: unknown): void
}

const realEnv = (): TriggerEnv => ({
  win: window,
  doc: document,
  now: () => Date.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (t) => window.clearTimeout(t as number),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (t) => window.clearInterval(t as number),
})

/**
 * ticket 462: repaint every terminal on screen whenever its surface may have gone stale, so nobody has to switch chats to fix it.
 * Light (glyph atlas + full refresh): window focus, page visible again. Heavy (new WebGL renderer too): the Mac woke from
 * sleep or the window was frozen (the heartbeat arrives late), the display or devicePixelRatio changed (moved between the two
 * 4K displays, zoom). A burst of triggers becomes one repaint after `settleMs`; the heaviest reason wins. Returns the uninstall.
 */
export function installRecoveryTriggers(target: Recoverable, cfg: RecoveryConfig, env: TriggerEnv = realEnv()): () => void {
  let timer: unknown = null
  let pending: { reason: RecoverReason; heavy: boolean } | null = null
  const schedule = (reason: RecoverReason, heavy: boolean): void => {
    pending = pending ? { reason: heavy && !pending.heavy ? reason : pending.reason, heavy: pending.heavy || heavy } : { reason, heavy }
    if (timer !== null) return
    timer = env.setTimeout(() => {
      timer = null
      const p = pending
      pending = null
      if (p) target.recoverVisible(p.reason, p.heavy)
    }, cfg.settleMs)
  }
  const onFocus = (): void => schedule('focus', false)
  const onVisible = (): void => { if (env.doc.visibilityState === 'visible') schedule('visible', false) }
  env.win.addEventListener('focus', onFocus)
  env.doc.addEventListener('visibilitychange', onVisible)

  // Wake: setInterval does not fire while the Mac sleeps, so a tick far later than the period means it did.
  let last = env.now()
  const beat = env.setInterval(() => {
    const t = env.now()
    const gap = t - last
    last = t
    if (gap > cfg.wakeGapMs) schedule('wake', true)
  }, cfg.heartbeatMs)

  // Display / devicePixelRatio change: a media query on the current ratio flips when it changes; re-arm for the new one.
  let mq: MediaQueryList | null = null
  const onDpr = (): void => { schedule('display', true); armDpr() }
  const armDpr = (): void => {
    mq?.removeEventListener('change', onDpr)
    mq = env.win.matchMedia(`(resolution: ${env.win.devicePixelRatio}dppx)`)
    mq.addEventListener('change', onDpr)
  }
  armDpr()

  return () => {
    env.win.removeEventListener('focus', onFocus)
    env.doc.removeEventListener('visibilitychange', onVisible)
    env.clearInterval(beat)
    mq?.removeEventListener('change', onDpr)
    if (timer !== null) env.clearTimeout(timer)
    timer = null
    pending = null
  }
}
