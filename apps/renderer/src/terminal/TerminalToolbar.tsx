import { ChevronDown, Copy, RefreshCw, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { keysFor, TERMINAL, TERMINAL_COPY, TERMINAL_FIND } from '@idx/protocol/config'
import { Button, DropdownMenu, Tooltip } from '../ui'
import { openTerminalFind } from './find-event.js'
import { terminalCopyEntries } from './copy-action.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

const C = TERMINAL_COPY.copy

/**
 * ticket 304: the strip above a terminal. It sits outside the terminal's own surface (never over the program's text) and holds
 * the Copy… menu on the right; on the left it says how to select when the program inside has the mouse.
 */
export function TerminalToolbar({ terminalId, ready, place = 'strip' }: { terminalId: string; ready: boolean;
  /** ticket 1899: its own strip above the terminal, or the right end of the pane's tab row (with words, or icons when the row is short). */
  place?: 'strip' | 'header' | 'header-icons' }) {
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
  const icons = place === 'header-icons'
  const size = icons ? ('sm' as const) : ('xs' as const)
  // In the tab row the "how to select" words give way to the tabs; the Copy button's hover text keeps them.
  const copyHint = captured && place !== 'strip' ? `${C.buttonHint}\n${C.selectHint}` : C.buttonHint
  // A narrow pane (two side by side) shows the icons alone; the names stay in the hover text.
  const word = (text: string) => (icons ? null : place === 'strip' ? <span className="hidden @xs:inline">{text}</span> : text)
  return (
    <div role="toolbar" aria-label="Terminal" data-testid="terminal-toolbar" className={`${place === 'strip' ? '@container ' : ''}flex h-control-xs shrink-0 items-center justify-between gap-2 text-xs text-muted-foreground ${place === 'strip' ? 'px-2' : 'ml-auto'}`}>
      <span data-testid="terminal-select-hint" className={place === 'strip' ? 'min-w-0 truncate' : 'sr-only'}>{captured ? C.selectHint : ''}</span>
      <div className="flex shrink-0 items-center gap-1">
      <Tooltip label={TERMINAL_FIND.copy.buttonHint} keys={keysFor('terminal.find')}>
        <Button size={size} variant="ghost-muted" disabled={!ready} aria-label={TERMINAL_FIND.copy.label} data-testid="terminal-find-button" onClick={() => openTerminalFind(terminalId)}>
          <Search aria-hidden />{word(TERMINAL_FIND.copy.button)}
        </Button>
      </Tooltip>
      <Tooltip label={TERMINAL.recovery.copy.hint}>
        <Button size={size} variant="ghost-muted" disabled={!ready} aria-label={TERMINAL.recovery.copy.label} data-testid="terminal-redraw-button" onClick={() => registry.redraw(terminalId)}>
          <RefreshCw aria-hidden />{word(TERMINAL.recovery.copy.button)}
        </Button>
      </Tooltip>
      <DropdownMenu label="Copy" align="end" entries={entries} open={open} onOpenChange={setOpen}
        trigger={(p) => (
          <Tooltip label={copyHint}>
            <Button {...p} size={size} variant="ghost-muted" disabled={!ready} aria-description={copyHint} aria-label={C.menuLabel} data-testid="terminal-copy">
              <Copy aria-hidden />{word(C.button)}<ChevronDown aria-hidden />
            </Button>
          </Tooltip>
        )} />
      </div>
    </div>
  )
}
