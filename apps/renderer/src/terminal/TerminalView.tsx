import { useEffect, useRef, useState } from 'react'
import type { TerminalOpenParamsInput } from '@idx/protocol/schemas'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

export interface TerminalViewProps {
  terminalId: string
  open: Omit<TerminalOpenParamsInput, 'terminalId'>
  visible: boolean
}

type ViewState = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string }

/** Never calls fit() itself: every geometry change goes through registry.fitAndSync (PTY-resize invariant). */
export function TerminalView({ terminalId, open, visible }: TerminalViewProps) {
  const registry = useTerminalRegistry()
  const ref = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  openRef.current = open
  const [state, setState] = useState<ViewState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const el = ref.current
    if (!el || !visible) return
    let cancelled = false
    let lease: number | null = null
    setState({ kind: 'loading' })
    registry.attach(el, { ...openRef.current, terminalId }).then(
      (r) => {
        if (cancelled) { registry.detach(terminalId, r.lease); return }
        lease = r.lease
        setState({ kind: 'ready' })
      },
      (err: unknown) => { if (!cancelled) setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) }) },
    )
    let raf = 0
    const refit = (): void => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => registry.fitAndSync(terminalId)) }
    const ro = new ResizeObserver(refit)
    ro.observe(el)
    window.addEventListener('focus', refit)
    document.addEventListener('visibilitychange', refit)
    return () => {
      cancelled = true
      ro.disconnect()
      cancelAnimationFrame(raf)
      window.removeEventListener('focus', refit)
      document.removeEventListener('visibilitychange', refit)
      if (lease !== null) registry.detach(terminalId, lease)
    }
  }, [registry, terminalId, visible, attempt])

  return (
    <div className="relative h-full w-full bg-[var(--code-background)]" data-testid="terminal-view">
      <div ref={ref} className="h-full w-full" />
      {state.kind === 'loading' && (
        <div role="status" className="absolute inset-0 grid place-items-center text-[length:var(--text-xs)] text-[color:var(--muted-foreground)]">
          Starting terminal…
        </div>
      )}
      {state.kind === 'error' && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-[var(--space-2)] text-[length:var(--text-sm)] text-[color:var(--foreground)]">
          <p>Terminal failed to start: {state.message}</p>
          <button
            type="button"
            className="h-[var(--control-height)] rounded-[var(--control-radius)] border border-[color:var(--border)] px-[var(--control-padding-x)] text-[length:var(--text-sm)]"
            onClick={() => setAttempt((a) => a + 1)}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  )
}
