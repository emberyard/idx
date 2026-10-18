import { useEffect } from 'react'
import { preload } from '../host/preload'
import { useShortcuts } from '../keys/shortcuts'
import { copyTerminalOutput } from './copy-action.js'
import { openTerminalFind } from './find-event.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

/**
 * ticket 304: ⌘⇧O (and Edit ▸ Copy Terminal Output, and ⌘K) copies the terminal in front. Edit ▸ Select All (⌘A) selects the
 * whole scrollback when the focus is in a terminal, and the page's own text everywhere else. Mounted once per window, so
 * the keys work from anywhere in it: the chat in terminal view, a panel tab, the drawer, a pop-out.
 */
export function TerminalCopyKeys() {
  const registry = useTerminalRegistry()
  useShortcuts({ 'terminal.copyOutput': () => { void copyTerminalOutput(registry, null, { kind: 'scrollback' }) }, 'terminal.find': () => { openTerminalFind(registry.front()) },
    'terminal.clear': () => { const id = registry.front(); if (id !== null) registry.clear(id) } })
  useEffect(() => preload().onMenuCommand((c) => {
    // ticket 315: ⌘F with the focus in a terminal finds in its scrollback (ChatView's transcript find stands down).
    if (c === 'find-in-transcript') { openTerminalFind(null); return }
    if (c !== 'select-all') return
    const inTerminal = document.activeElement?.closest('[data-testid=terminal-view]') != null
    const id = inTerminal ? registry.front() : null
    if (id !== null && registry.selectAll(id)) return
    document.execCommand('selectAll')
  }), [registry])
  return null
}
