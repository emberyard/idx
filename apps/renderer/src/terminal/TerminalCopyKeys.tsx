import { useShortcuts } from '../keys/shortcuts'
import { copyTerminalOutput } from './copy-action.js'
import { useTerminalRegistry } from './TerminalRegistryContext.js'

/**
 * ticket 304: ⌘⇧O (and Edit ▸ Copy Terminal Output, and ⌘K) copies the terminal in front. Mounted once per window, so the key
 * works from anywhere in it: the chat in terminal view, a panel tab, the drawer, a pop-out.
 */
export function TerminalCopyKeys() {
  const registry = useTerminalRegistry()
  useShortcuts({ 'terminal.copyOutput': () => { void copyTerminalOutput(registry, null, { kind: 'scrollback' }) } })
  return null
}
