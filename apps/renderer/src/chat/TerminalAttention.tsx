import { useEffect, useState } from 'react'
import { ATTENTION } from '#config'
import { StatusGlyph } from '../ui'
import { useChatAttention as useAttentionState } from '../store/attention'
import type { ViewportState } from '../terminal/terminal-registry.js'
import { useTerminalRegistry } from '../terminal/TerminalRegistryContext.js'
import { Button, Tooltip } from '../ui';

export type ChatAttention = 'waiting' | 'done' | null

/**
 * ticket 416 / ticket 636: what the chat in this terminal asks of him, from the one attention state (`chatAttention`): it needs you
 * (approve, answer, error, Stuck, Failing), or it has a new reply he has not looked at yet.
 */
export function useChatAttention(sessionId: string | undefined): ChatAttention {
  const a = useAttentionState(sessionId ?? '')
  if (!sessionId) return null
  return a.state === 'needs_you' ? 'waiting' : a.state === 'new_reply' ? 'done' : null
}

/** ticket 416 / ticket 636: the pane edge pulses once (`ATTENTION.flashMs`) when the chat starts needing you; a finished reply never flashes. */
export function useAttentionFlash(kind: ChatAttention): ChatAttention {
  const [flash, setFlash] = useState<ChatAttention>(null)
  useEffect(() => {
    if (kind !== 'waiting') { setFlash(null); return undefined }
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
    <Tooltip label={C.chipJump} className="absolute right-5 top-2 layer-sticky">
      <Button variant="quiet" size="sm" data-testid="terminal-waiting-chip" data-kind={kind} aria-description={C.chipJump}
        onClick={() => { registry.scrollToBottom(terminalId); registry.focus(terminalId) }} className="inline-flex items-center gap-1.5 text-foreground">
        <StatusGlyph kind={kind === 'waiting' ? 'approval' : 'done'} label={kind === 'waiting' ? 'Needs you' : 'Finished'} />
        {text}
      </Button>
    </Tooltip>
  )
}
