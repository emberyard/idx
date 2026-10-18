/** ticket 315: ⌘F (or ⌘K "Find in the terminal") asks the terminal view that has the focus, or the front one, to open its find bar. */
export const TERMINAL_FIND_EVENT = 'idx:terminal-find'

/** The terminal view the keyboard focus is in, if any. */
export function focusedTerminalView(): HTMLElement | null {
  const a = document.activeElement
  return a instanceof Element ? a.closest<HTMLElement>('[data-testid=terminal-view]') : null
}

/** Opens the find bar of the terminal with the focus; else the terminal `fallbackId` (the front one). Returns false when there is none on screen. */
export function openTerminalFind(fallbackId: string | null): boolean {
  const view = focusedTerminalView() ?? (fallbackId === null ? null : document.querySelector<HTMLElement>(`[data-terminal-id="${CSS.escape(fallbackId)}"]`))
  if (!view) return false
  view.dispatchEvent(new CustomEvent(TERMINAL_FIND_EVENT))
  return true
}
