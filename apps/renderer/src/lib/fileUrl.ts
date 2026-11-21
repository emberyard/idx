import { RENDERER } from '#config';
/** `/Users/r/a b#1.png` → `idx-file://local/Users/r/a%20b%231.png` (same encoding as the desktop's scheme handler). An inline `data:` picture (the screen lab) is already a URL. */
export const fileUrl = (absPath: string): string =>
  absPath.startsWith('data:') ? absPath : `${RENDERER.fileUrlScheme}://local${absPath.split('/').map(encodeURIComponent).join('/')}`;
export const joinPath = (root: string, rel: string): string => `${root.replace(/\/$/, '')}/${rel.replace(/^\//, '')}`;
export const basename = (p: string): string => p.split('/').filter(Boolean).at(-1) ?? p;
