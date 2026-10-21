import { useEffect, useState } from 'react'
import { ATTENTION } from '#config'
import { StatusGlyph } from '../ui'
import { useIdx } from '../store/context'
import { isUnread } from '../store/selectors'
import type { ViewportState } from '../terminal/terminal-registry.js'
import { useTerminalRegistry } from '../terminal/TerminalRegistryContext.js'

export type ChatAttention = 'waiting' | 'done' | null

/** ticket 416: what the chat in this terminal asks of him: Claude is waiting (needs you), or it finished and he has not looked yet. */
export function useChatAttention(sessionId: string | undefined): ChatAttention {
  return useIdx((s) => {
    if (!sessionId) return null
    if (s.sessions[sessionId]?.status === 'needs_you') return 'waiting'
    return isUnread(s, sessionId) ? 'done' : null
  })
}

/** ticket 416: the pane edge pulses once (`ATTENTION.flashMs`) when the chat starts waiting or finishes while this terminal is in front. */
export function useAttentionFlash(kind: ChatAttention): ChatAttention {
  const [flash, setFlash] = useState<ChatAttention>(null)
  useEffect(() => {
    if (kind === null) { setFlash(null); return undefined }
    setFlash(kind)
    const t = window.setTimeout(() => setFlash(null), ATTENTION.flashMs)
    return () => window.clearTimeout(t)
  }, [kind])
  return flash
}

/**
 * ticket 416: "Claude is waiting for you" (or "Claude finished") as a chip in the terminal's top corner, shown only while the terminal is
 * scrolled up, where the prompt cannot be seen. At the bottom the prompt itself is in sight and the chip would only repeat it.
 * Status is told by shape (the same diamond / check as the sidebar); one click jumps to the latest output and focuses the terminal.
 */
export function WaitingChip({ terminalId, kind }: { terminalId: string; kind: Exclude<ChatAttention, null> }) {
  const registry = useTerminalRegistry()
  const [v, setV] = useState<ViewportState>({ atBottom: true, newOutput: false })
  useEffect(() => registry.onViewport(terminalId, setV), [registry, terminalId])
  if (v.atBottom) return null
  const C = ATTENTION.copy
  const text = kind === 'waiting' ? C.chip : C.chipDone
  return (
    <button type="button" data-testid="terminal-waiting-chip" data-kind={kind} title={C.chipJump}
      className="absolute right-5 top-2 z-10 inline-flex h-control-xs items-center gap-1.5 rounded-control border border-border bg-popover px-2 text-xs text-popover-foreground shadow-menu transition-quick hover:bg-hover"
      onClick={() => { registry.scrollToBottom(terminalId); registry.focus(terminalId) }}>
      <StatusGlyph kind={kind === 'waiting' ? 'approval' : 'done'} label={kind === 'waiting' ? 'Needs you' : 'Finished'} />
      {text}
    </button>
  )
}
