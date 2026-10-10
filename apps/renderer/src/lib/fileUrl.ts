import { RENDERER } from '#config';
export const fileUrl = (absPath: string): string => `${RENDERER.fileUrlScheme}://local${encodeURI(absPath)}`;
export const joinPath = (root: string, rel: string): string => `${root.replace(/\/$/, '')}/${rel.replace(/^\//, '')}`;
export const basename = (p: string): string => p.split('/').filter(Boolean).at(-1) ?? p;
