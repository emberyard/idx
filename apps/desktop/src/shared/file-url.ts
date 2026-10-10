/** Custom scheme that serves local preview files read-only (see main/files). */
export const FILE_SCHEME = 'idx-file';
/** Fixed host so the standard-scheme URL parser keeps the absolute path intact. */
export const FILE_HOST = 'local';

/** `/Users/r/a b.png` → `idx-file://local/Users/r/a%20b.png` */
export function toIdxFileUrl(absPath: string): string {
  const encoded = absPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  return `${FILE_SCHEME}://${FILE_HOST}${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}
