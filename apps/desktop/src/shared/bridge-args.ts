/** Non-secret per-window arguments passed via webPreferences.additionalArguments (visible in `ps`). */
export interface BridgeArgs { windowId: string }

const WIN = '--idx-window-id=';

export function encodeBridgeArgs(a: BridgeArgs): string[] {
  return [`${WIN}${a.windowId}`];
}

export function parseBridgeArgs(argv: readonly string[]): BridgeArgs | null {
  const w = argv.find((s) => s.startsWith(WIN));
  if (!w) return null;
  const windowId = w.slice(WIN.length);
  return windowId === '' ? null : { windowId };
}
