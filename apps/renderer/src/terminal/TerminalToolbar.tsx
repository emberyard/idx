import { ChevronDown, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TERMINAL_COPY } from '@idx/protocol/config'
import { Button, DropdownMenu } from '../ui'
import { terminalCopyEntries } from './copy-action.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

const C = TERMINAL_COPY.copy

/**
 * ticket 304: the strip above a terminal. It sits outside the terminal's own surface (never over the program's text) and holds
 * the Copy… menu on the right; on the left it says how to select when the program inside has the mouse.
 */
export function TerminalToolbar({ terminalId, ready }: { terminalId: string; ready: boolean }) {
  const registry = useTerminalRegistry()
  const [captured, setCaptured] = useState(false)
  useEffect(() => {
    if (!ready) return undefined
    const read = (): void => setCaptured(registry.mouseCaptured?.(terminalId) === true)
    read()
    const t = window.setInterval(read, TERMINAL_COPY.hintPollMs)
    return () => window.clearInterval(t)
  }, [registry, terminalId, ready])
  // Controlled open state: opening re-renders this, so the entries ("Current selection" is off without a selection) are read fresh.
  const [open, setOpen] = useState(false)
  const entries = terminalCopyEntries(registry, terminalId)
  return (
    <div role="toolbar" aria-label="Terminal" data-testid="terminal-toolbar" className="flex h-control-xs shrink-0 items-center justify-between gap-2 px-2 text-xs text-muted-foreground">
      <span data-testid="terminal-select-hint" className="min-w-0 truncate">{captured ? C.selectHint : ''}</span>
      <DropdownMenu label="Copy" align="end" entries={entries} open={open} onOpenChange={setOpen}
        trigger={(p) => (
          <Button {...p} size="xs" variant="ghost-muted" disabled={!ready} title={C.buttonHint} aria-label={C.menuLabel} data-testid="terminal-copy">
            <Copy aria-hidden />{C.button}<ChevronDown aria-hidden />
          </Button>
        )} />
    </div>
  )
}
