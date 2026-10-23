import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TerminalOpenParamsInput } from '@idx/protocol/schemas'
import { START_OVER } from '@idx/protocol/config'
import { startOverReason, type StartOverReason } from './startOverReason.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'
import type { RestoredInfo } from './terminal-registry.js'
import { TerminalToolbar } from './TerminalToolbar.js'
import { TerminalFind } from './TerminalFind.js'
import { ScrollToBottom } from './ScrollToBottom.js'
import { TERMINAL_FIND_EVENT } from './find-event.js'
import { classifyStartFailure } from '@idx/protocol/config-start-failure'
import { StartFailureView } from '../startfailure/StartFailureView.js'

/**
 * ticket 69: a restored tab never re-runs its old command by itself. A chat handoff (or a `claude` tab whose conversation
 * was captured) offers Resume; any other command offers Run again.
 */
export function rerunLabel(r: RestoredInfo | undefined): 'Resume' | 'Run again' | null {
  const l = r?.launch
  if (!l || l.type === 'shell') return null
  if (l.type === 'claude-handoff' || (l.type === 'claude' && l.resumeId !== undefined)) return 'Resume'
  return 'Run again'
}

export interface TerminalViewProps {
  terminalId: string
  open: Omit<TerminalOpenParamsInput, 'terminalId'>
  visible: boolean
  /**
   * ticket 117: a restored Claude tab resumes its conversation as soon as it is first shown (Settings ▸ General). Lazy by
   * design: 100+ restored tabs cost nothing until looked at. Other commands still only offer Run again.
   */
  autoResume?: boolean | undefined
  /** ticket 304: the strip with the Copy… menu above the terminal (default on; a sign-in terminal has none). */
  toolbar?: boolean | undefined
  /**
   * ticket 375: a chat held by this terminal can be started over (a fresh provider session id for the same chat). When the CLI
   * refuses the chat ("already in use", "No conversation found"), one calm line offers it; the terminal then starts again.
   */
  recovery?: { startOver(): Promise<void> } | undefined
  /** ticket 531: the terminal attached (the CLI started). A chat marks its account as working here. */
  onReady?: (() => void) | undefined
  /**
   * ticket 531: the screen for a start that failed. A chat passes the connected `StartFailure` (Switch, Choose another CLI, Back...);
   * any other terminal gets the plain one: reason, Retry, Copy details.
   */
  renderFailure?: ((f: { message: string; retry: () => void; retrying: boolean }) => ReactNode) | undefined
}

type ViewState = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string }

/** Never calls fit() itself: every geometry change goes through registry.fitAndSync (PTY-resize invariant). */
export function TerminalView({ terminalId, open, visible, autoResume = false, toolbar = true, recovery, onReady, renderFailure }: TerminalViewProps) {
  const registry = useTerminalRegistry()
  const ref = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  openRef.current = open
  const autoResumeRef = useRef(autoResume)
  autoResumeRef.current = autoResume
  const [state, setState] = useState<ViewState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [restored, setRestored] = useState<RestoredInfo | undefined>(undefined)
  const [rerunning, setRerunning] = useState(false)
  const [refused, setRefused] = useState<StartOverReason | null>(null)
  const [startingOver, setStartingOver] = useState(false)
  const hasRecovery = recovery !== undefined
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const recoveryRef = useRef(recovery)
  recoveryRef.current = recovery
  const [find, setFind] = useState<{ open: boolean; seq: number }>({ open: false, seq: 0 })
  const viewRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const v = viewRef.current
    if (!v) return undefined
    const open = (): void => setFind((f) => ({ open: true, seq: f.seq + 1 }))
    v.addEventListener(TERMINAL_FIND_EVENT, open)
    return () => v.removeEventListener(TERMINAL_FIND_EVENT, open)
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el || !visible) return
    let cancelled = false
    let lease: number | null = null
    let offOutput: (() => void) | undefined
    setState({ kind: 'loading' })
    registry.attach(el, { ...openRef.current, terminalId }).then(
      (r) => {
        if (cancelled) { registry.detach(terminalId, r.lease); return }
        lease = r.lease
        if (hasRecovery) offOutput = registry.onOutput?.(terminalId, (tail) => setRefused(startOverReason(tail)))
        if (autoResumeRef.current && rerunLabel(r.restored) === 'Resume') {
          setRestored(undefined)
          setRerunning(true)
          registry.rerun(terminalId).then(() => setRerunning(false), (e: unknown) => { setRerunning(false); setRestored(r.restored); setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }) })
        } else setRestored(r.restored)
        setState({ kind: 'ready' })
        onReadyRef.current?.()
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
      offOutput?.()
      ro.disconnect()
      cancelAnimationFrame(raf)
      window.removeEventListener('focus', refit)
      document.removeEventListener('visibilitychange', refit)
      if (lease !== null) registry.detach(terminalId, lease)
    }
  }, [registry, terminalId, visible, attempt, hasRecovery])

  return (
    <div ref={viewRef} className="relative flex h-full w-full flex-col bg-[var(--code-background)]" data-testid="terminal-view" data-terminal-id={terminalId}>
      {toolbar && visible ? <TerminalToolbar terminalId={terminalId} ready={state.kind === 'ready'} /> : null}
      {refused !== null && visible ? (
        <div role="status" data-testid="terminal-start-over" className="flex shrink-0 items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{START_OVER.copy[refused]}</span>
          <button
            type="button"
            disabled={startingOver}
            className="h-control-xs shrink-0 rounded-[var(--control-radius)] border border-[color:var(--border)] px-[var(--control-padding-x)] text-[color:var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-[var(--disabled-opacity)]"
            onClick={() => {
              setStartingOver(true)
              void (recoveryRef.current?.startOver() ?? Promise.reject(new Error('no recovery')))
                .then(() => registry.rerun(terminalId, true))
                .then(() => setRefused(null), () => undefined)
                .finally(() => setStartingOver(false))
            }}
          >
            {startingOver ? START_OVER.copy.working : START_OVER.copy.action}
          </button>
        </div>
      ) : null}
      <div ref={ref} className="min-h-0 w-full flex-1" />
      {state.kind === 'ready' && visible ? <ScrollToBottom terminalId={terminalId} /> : null}
      {find.open && visible ? <TerminalFind terminalId={terminalId} seq={find.seq} onClose={() => setFind((f) => ({ ...f, open: false }))} /> : null}
      {state.kind === 'ready' && rerunLabel(restored) !== null && (
        <div
          role="group"
          aria-label="Restored terminal"
          className="absolute right-[var(--space-2)] top-[var(--space-2)] flex items-center gap-[var(--space-2)] rounded-[var(--control-radius)] border border-[color:var(--border)] bg-[var(--background)] pl-[var(--control-padding-x)] text-[length:var(--text-xs)] text-[color:var(--muted-foreground)]"
        >
          <span>Not re-run after restart</span>
          <button
            type="button"
            disabled={rerunning}
            className="h-[var(--control-height)] rounded-[var(--control-radius)] px-[var(--control-padding-x)] text-[color:var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-[var(--disabled-opacity)]"
            onClick={() => {
              setRerunning(true)
              registry.rerun(terminalId).then(() => setRestored(undefined), (e: unknown) => { setRerunning(false); setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }) })
            }}
          >
            {rerunLabel(restored)}
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            className="h-[var(--control-height)] px-[var(--space-2)] hover:text-[color:var(--foreground)]"
            onClick={() => setRestored(undefined)}
          >
            ×
          </button>
        </div>
      )}
      {state.kind === 'loading' && (
        <div role="status" className="absolute inset-0 grid place-items-center text-[length:var(--text-xs)] text-[color:var(--muted-foreground)]">
          Starting terminal…
        </div>
      )}
      {state.kind === 'error' && (
        <div className="absolute inset-0 grid place-items-center overflow-auto bg-[var(--background)]">
          {renderFailure
            ? renderFailure({ message: state.message, retry: () => setAttempt((a) => a + 1), retrying: false })
            : <StartFailureView kind={classifyStartFailure(state.message)} message={state.message} retry={{ label: 'Retry', onClick: () => setAttempt((a) => a + 1) }} />}
        </div>
      )}
    </div>
  )
}
