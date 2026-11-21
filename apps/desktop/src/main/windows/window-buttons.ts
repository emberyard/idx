/** IDX-1259: the native window buttons (red, yellow, green) are on screen on every Mac window except one in native full screen. Other platforms draw none over the page. */
export function windowButtonsShown(platform: string, fullScreen: boolean): boolean {
  return platform === 'darwin' && !fullScreen;
}
