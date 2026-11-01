/**
 * capturePage needs a frame the window has presented. A hidden scratch window (and a minimized one) has none:
 * capturePage hangs or comes back empty. Callers then ask CDP to render a frame.
 */
export function presentedFrameAvailable(ownerVisible: boolean): boolean {
  return ownerVisible;
}
