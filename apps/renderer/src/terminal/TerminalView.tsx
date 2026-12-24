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
import { classifyStartFailure, START_FAILURE } from '@idx/protocol/config-start-failure'
import { stripAnsi } from './copy-text.js'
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
  recovery?: { startOver(): Promise<void>; /** ticket 1667: leave the terminal for the chat view. */ backToChat?: (() => void) | undefined } | undefined
  /** ticket 531: the terminal attached (the CLI started). A chat marks its account as working here. */
  onReady?: (() => void) | undefined
  /**
   * ticket 531: the screen for a start that failed. A chat passes the connected `StartFailure` (Switch, Choose another CLI, Back...);
   * any other terminal gets the plain one: reason, Retry, Copy details.
   */
  renderFailure?: ((f: { message: string; retry: () => void; retrying: boolean; kind?: 'ended' | undefined }) => ReactNode) | undefined
  /**
   * ticket 531: start the process again after it ended at once. The ended PTY is gone (a CLI that is not found ends its shell), so
   * writing the command into it again does nothing: a chat hands the terminal back and opens a new one. Default: run it again in place.
   */
  restart?: (() => Promise<unknown>) | undefined
  /** ticket 1917: the process ended (a sign-in command finished). */
  onExit?: (() => void) | undefined
}

type ViewState = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string; ended?: true; gone?: true }

/** Never calls fit() itself: every geometry change goes through registry.fitAndSync (PTY-resize invariant). */
export function TerminalView({ terminalId, open, visible, autoResume = false, toolbar = true, recovery, onReady, renderFailure, restart, onExit }: TerminalViewProps) {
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
  // ticket 1962: a plain terminal whose shell ended (`exit`) says so and offers a new one; a chat's CLI and a command have their own way back.
  const [ended, setEnded] = useState(false)
  const [startingOver, setStartingOver] = useState(false)
  const hasRecovery = recovery !== undefined
  const onExitRef = useRef(onExit)
  onExitRef.current = onExit
  const renderFailureRef = useRef(renderFailure)
  renderFailureRef.current = renderFailure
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
    let offLink: (() => void) | undefined
    // A restored tab (first shown, or opened again after the host restarted): a chat resumes, anything else is only offered.
    const settle = (r: RestoredInfo | undefined): void => {
      if (autoResumeRef.current && rerunLabel(r) === 'Resume') {
        setRestored(undefined)
        setRerunning(true)
        registry.rerun(terminalId).then(() => setRerunning(false), (e: unknown) => { setRerunning(false); setRestored(r); setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }) })
      } else { setRerunning(false); setRestored(r) }
      setState({ kind: 'ready' })
    }
    setState({ kind: 'loading' })
    setEnded(false)
    registry.attach(el, { ...openRef.current, terminalId }).then(
      (r) => {
        if (cancelled) { registry.detach(terminalId, r.lease); return }
        lease = r.lease
        // ticket 1862: the host came back (opened again), or it no longer has this terminal (keys reach nothing).
        const offReopen = registry.onReopen?.(terminalId, (x) => {
          if (cancelled) return
          if ('error' in x) setState({ kind: 'error', message: x.error })
          else settle(x.restored)
        })
        const offGone = registry.onGone?.(terminalId, () => {
          if (!cancelled) setState((s) => (s.kind === 'error' ? s : { kind: 'error', message: START_FAILURE.copy.terminalEnded, ended: true, gone: true }))
        })
        const offEnded = onExitRef.current ? registry.onExit?.(terminalId, () => onExitRef.current?.()) : undefined
        const launch = openRef.current.launch
        const plain = !renderFailureRef.current && !onExitRef.current && (!launch || launch.type === 'shell')
        const offShell = plain ? registry.onExit?.(terminalId, () => { if (!cancelled) setEnded(true) }) : undefined
        if (plain && registry.exited?.(terminalId)) setEnded(true) // it ended while another tab was in front
        offLink = () => { offReopen?.(); offGone?.(); offEnded?.(); offShell?.() }
        if (hasRecovery) offOutput = registry.onOutput?.(terminalId, (tail) => setRefused(startOverReason(tail)))
        // ticket 531: a chat's CLI that ends right after it was opened never started: the failure screen, with the CLI's own last words under Details.
        if (renderFailureRef.current && !r.restored) {
          let tail = ''
          const offTail = registry.onOutput?.(terminalId, (t) => { tail = t })
          const offExit = registry.onExit?.(terminalId, ({ code, sinceOpenMs }) => {
            const early = (code !== 0 && sinceOpenMs < START_FAILURE.earlyExitMs) || sinceOpenMs < START_FAILURE.instantExitMs
            if (!early || cancelled) return
            const words = stripAnsi(tail).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-START_FAILURE.tailLines).join('\n')
            setState({ kind: 'error', message: `${words}\n[process exited with code ${code ?? 'unknown'}]`.trim(), ended: true })
          })
          const prev = offOutput
          offOutput = () => { prev?.(); offTail?.(); offExit?.() }
        }
        if (r.pending) return // the connection dropped meanwhile: onReopen finishes this
        settle(r.restored)
        onReadyRef.current?.()
      },
      (err: unknown) => { if (!cancelled) setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) }) },
    )
    let raf = 0
    const refit = (): void => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => registry.fitAndSync(terminalId)) }
    const ro = new ResizeObserver(refit)
    ro.observe(el)
    // ticket 1663: the whole view too: a sibling above the terminal that grows takes height without the terminal's own box changing first.
    if (viewRef.current) ro.observe(viewRef.current)
    window.addEventListener('focus', refit)
    document.addEventListener('visibilitychange', refit)
    return () => {
      cancelled = true
      offOutput?.()
      offLink?.()
      ro.disconnect()
      cancelAnimationFrame(raf)
      window.removeEventListener('focus', refit)
      document.removeEventListener('visibilitychange', refit)
      if (lease !== null) registry.detach(terminalId, lease)
    }
  }, [registry, terminalId, visible, attempt, hasRecovery])

  // ticket 531: a start that failed to attach is attached again; a process that ended at once is run again (the same command, planned by the host).
  const retry = (): void => {
    if (state.kind === 'error' && state.ended && !(state.gone && !restart)) {
      const message = state.message
      setState({ kind: 'loading' })
      Promise.resolve(restart ? restart() : registry.rerun(terminalId, true)).then(() => setState({ kind: 'ready' }), (e: unknown) => setState({ kind: 'error', message: e instanceof Error ? e.message : message, ended: true }))
    } else {
      if (state.kind === 'error' && state.gone) registry.invalidate?.(terminalId)
      setAttempt((a) => a + 1)
    }
  }
  return (
    <div ref={viewRef} className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-well" data-testid="terminal-view" data-terminal-id={terminalId}>
      {toolbar && visible ? <TerminalToolbar terminalId={terminalId} ready={state.kind === 'ready'} /> : null}
      {refused !== null && visible ? (
        <div role="status" data-testid="terminal-start-over" className="flex shrink-0 items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{START_OVER.copy[refused]}</span>
          <button
            type="button"
            disabled={refused !== 'otherAccount' && startingOver}
            className="h-control-xs shrink-0 rounded-md border border-border px-2 text-foreground state-fill focus-ring disabled:text-muted-foreground"
            onClick={() => {
              if (refused === 'otherAccount') { recoveryRef.current?.backToChat?.(); return }
              setStartingOver(true)
              void (recoveryRef.current?.startOver() ?? Promise.reject(new Error('no recovery')))
                .then(() => registry.rerun(terminalId, true))
                .then(() => setRefused(null), () => undefined)
                .finally(() => setStartingOver(false))
            }}
          >
            {refused === 'otherAccount' ? START_OVER.copy.backToChat : startingOver ? START_OVER.copy.working : START_OVER.copy.action}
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
          className="absolute right-2 top-2 flex items-center gap-2 rounded-md border border-border bg-background pl-2 text-xs text-muted-foreground"
        >
          <span>Not re-run after restart</span>
          <button
            type="button"
            disabled={rerunning}
            className="h-control rounded-md px-2 text-foreground state-fill focus-ring disabled:text-muted-foreground"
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
            className="h-control px-2 text-muted-foreground hover:text-foreground focus-ring"
            onClick={() => setRestored(undefined)}
          >
            ×
          </button>
        </div>
      )}
      {state.kind === 'ready' && ended && visible ? (
        <div role="group" aria-label={START_FAILURE.copy.terminalEnded} data-testid="terminal-ended" className="absolute right-2 top-2 flex items-center gap-2 rounded-md border border-border bg-background pl-2 text-xs text-muted-foreground">
          <span>{START_FAILURE.copy.terminalEnded}</span>
          <button
            type="button"
            className="h-control rounded-md px-2 text-foreground state-fill focus-ring"
            onClick={() => { registry.invalidate?.(terminalId); setAttempt((a) => a + 1) }}
          >
            {START_FAILURE.copy.restart}
          </button>
        </div>
      ) : null}
      {state.kind === 'loading' && (
        <div role="status" className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">
          Starting terminal…
        </div>
      )}
      {state.kind === 'error' && (
        <div className="absolute inset-0 grid place-items-center overflow-auto bg-background">
          {renderFailure
            ? renderFailure({ message: state.message, retry, retrying: false, ...(state.gone ? { kind: 'ended' as const } : {}) })
            : <StartFailureView kind={state.gone ? 'ended' : classifyStartFailure(state.message)} message={state.message} retry={{ label: state.gone ? START_FAILURE.copy.restart : START_FAILURE.copy.retry, onClick: retry }} />}
        </div>
      )}
    </div>
  )
}
