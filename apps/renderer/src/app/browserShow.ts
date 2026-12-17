/**
 * ticket 1812: a chat drives its project's browser headless, like Playwright (main loads the page in its own view; nothing needs to be on
 * screen). The window only shows the Browser panel when that project is already the one in front. It never switches project for it:
 * the person may be working somewhere else, and a background chat must not pull them away.
 */
export function showBrowserHere(activeProjectId: string | null | undefined, projectId: string): boolean {
  return activeProjectId != null && activeProjectId === projectId;
}
