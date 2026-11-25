/**
 * IDX-1411 (security audit 25 Nov, NEEDS-VALIDATION 5): the Electron fuses turn off `--inspect` and NODE_OPTIONS on a packaged app,
 * but `--remote-debugging-port` / `--remote-debugging-pipe` are Chromium switches that no fuse covers. `open -a IDX --args
 * --remote-debugging-port=9222` (a process of the same Mac user, e.g. an agent) would give that process the whole renderer and the
 * app's full host token. A packaged app refuses to run with one. The unpackaged dev app (every live check) is unchanged.
 */
export const REFUSED_DEBUG_SWITCHES: readonly string[] = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-publish-uid'];

/** The first refused switch present, or null. A dev (unpackaged) app is never refused. */
export function refusedDebugSwitch(isPackaged: boolean, hasSwitch: (name: string) => boolean): string | null {
  if (!isPackaged) return null;
  return REFUSED_DEBUG_SWITCHES.find((s) => hasSwitch(s)) ?? null;
}
