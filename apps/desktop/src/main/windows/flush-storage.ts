/** Writes Chromium storage (localStorage, including an unsent question choice) before quit. A quit that skips this drops the last write. */
export function flushRendererStorage(session: { defaultSession: { flushStorageData: () => void } }): void {
  try { session.defaultSession.flushStorageData(); } catch { /* already quitting */ }
}
