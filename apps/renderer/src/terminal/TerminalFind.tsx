import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { keysFor, TERMINAL_FIND } from '@idx/protocol/config'
import { IconButton, Input, Tooltip } from '../ui'
import { cn } from '../lib/cn'
import type { FindResults } from './terminal-registry.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

const C = TERMINAL_FIND.copy

/** Is `q` usable as a regular expression (the box says "Invalid pattern" instead of searching). */
export function validPattern(q: string): boolean {
  try { new RegExp(q); return true } catch { return false }
}

/**
 * ticket 315: the find bar over a terminal. Searches the whole scrollback (xterm's buffer, not only the screen) and paints
 * every match; ↵ next, ⇧↵ previous, Esc closes and puts the cursor back in the terminal. `seq` re-focuses an open bar when
 * ⌘F is pressed again. Match / regex toggles are remembered while the bar is open.
 */
export function TerminalFind({ terminalId, seq, onClose }: { terminalId: string; seq: number; onClose: () => void }) {
  const registry = useTerminalRegistry()
  const box = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [regex, setRegex] = useState(false)
  const [res, setRes] = useState<FindResults | null>(null)
  const invalid = regex && query !== '' && !validPattern(query)
  // The selected text (one line) becomes the query, like ⌘E / ⌘F in a browser.
  useEffect(() => {
    void registry.readText(terminalId, { kind: 'selection' }).then((r) => {
      const t = r?.text ?? ''
      if (t !== '' && !t.includes('\n') && t.length <= TERMINAL_FIND.prefillMaxChars) setQuery(t)
    }, () => {})
  }, [registry, terminalId])
  useEffect(() => { box.current?.focus(); box.current?.select() }, [seq])
  useEffect(() => registry.onFindResults(terminalId, setRes), [registry, terminalId])
  useEffect(() => () => registry.clearFind(terminalId), [registry, terminalId])
  // Re-search as the query or a toggle changes (the match nearest the current one stays selected).
  useEffect(() => {
    if (invalid) { registry.clearFind(terminalId); return }
    registry.find(terminalId, query, { caseSensitive: matchCase, regex }, 'edit')
  }, [registry, terminalId, query, matchCase, regex, invalid])
  const step = (dir: 'next' | 'previous'): void => { if (!invalid) registry.find(terminalId, query, { caseSensitive: matchCase, regex }, dir) }
  const close = (): void => { registry.clearFind(terminalId); onClose(); registry.focus(terminalId) }
  const count = res?.count ?? 0
  const status = query === '' ? '' : invalid ? C.invalid : count <= 0 ? C.none
    : `${res!.index >= 0 ? `${res!.index + 1} of ` : ''}${count >= TERMINAL_FIND.highlightLimit ? C.more(count) : count}`
  return (
    <div role="search" aria-label={C.label} data-testid="terminal-find"
      className="absolute right-3 top-control-xs z-20 mt-1 flex items-center gap-1 rounded-lg border border-border bg-popover p-1 shadow-none">
      <Input ref={box} type="search" aria-label={C.label} placeholder={C.placeholder} value={query} className="h-control-sm w-find-input text-sm"
        data-testid="terminal-find-input"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? 'previous' : 'next') }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
        }} />
      <span role="status" data-testid="terminal-find-status" className="min-w-find-count px-1 text-center text-xs tabular-nums text-muted-foreground">{status}</span>
      <Tooltip label={C.caseLabel}>
        <IconButton label={C.caseLabel} size="xs" variant="ghost-muted" aria-pressed={matchCase} data-testid="terminal-find-case"
          className={cn(matchCase && 'bg-hover text-foreground')} onClick={() => setMatchCase((v) => !v)}><span aria-hidden className="text-xs font-semibold">Aa</span></IconButton>
      </Tooltip>
      <Tooltip label={C.regexLabel}>
        <IconButton label={C.regexLabel} size="xs" variant="ghost-muted" aria-pressed={regex} data-testid="terminal-find-regex"
          className={cn(regex && 'bg-hover text-foreground')} onClick={() => setRegex((v) => !v)}><span aria-hidden className="font-mono text-xs font-semibold">.*</span></IconButton>
      </Tooltip>
      <Tooltip label={C.previous} keys={keysFor('find.prev')}><IconButton label={C.previous} size="xs" variant="ghost-muted" disabled={count <= 0} onClick={() => step('previous')}><ChevronUp /></IconButton></Tooltip>
      <Tooltip label={C.next} keys={keysFor('find.next')}><IconButton label={C.next} size="xs" variant="ghost-muted" disabled={count <= 0} onClick={() => step('next')}><ChevronDown /></IconButton></Tooltip>
      <IconButton label="Close find" size="xs" variant="ghost-muted" onClick={close}><X /></IconButton>
    </div>
  )
}
