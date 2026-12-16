/** Ticket 1786: the Files panel the keyboard focus is in, if any. The chat's find (⌘F) stands down there: the panel's filter takes the key. */
export function focusedFilesPanel(): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof Element ? a.closest<HTMLElement>('[data-fold-region="files"]') : null;
}
