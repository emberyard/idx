/** Non-secret per-window arguments passed via webPreferences.additionalArguments (visible in `ps`). */
export interface BridgeArgs { windowId: string; /** IDX-7: absent = a project window. */ kind?: 'project' | 'view' }

const WIN = '--idx-window-id=';
const KIND = '--idx-window-kind=';

export function encodeBridgeArgs(a: BridgeArgs): string[] {
  return [`${WIN}${a.windowId}`, ...(a.kind === 'view' ? [`${KIND}view`] : [])];
}

export function parseBridgeArgs(argv: readonly string[]): BridgeArgs | null {
  const w = argv.find((s) => s.startsWith(WIN));
  if (!w) return null;
  const windowId = w.slice(WIN.length);
  if (windowId === '') return null;
  return argv.includes(`${KIND}view`) ? { windowId, kind: 'view' } : { windowId };
}
