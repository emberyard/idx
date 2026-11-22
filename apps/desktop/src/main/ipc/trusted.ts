import { pathToFileURL } from 'node:url';
import type { RendererEntry } from '../paths';

export function isTrustedRendererUrl(url: string, entry: RendererEntry): boolean {
  if (url === '') return false;
  try {
    if (entry.kind === 'url') return new URL(url).origin === new URL(entry.url).origin;
    // IDX-1336: the app's own page on its scheme, exactly (a custom scheme's URL origin reads as "null", so never compare origins).
    if (entry.kind === 'scheme') return url.split(/[?#]/)[0] === entry.url;
    return url.split(/[?#]/)[0] === pathToFileURL(entry.path).href;
  } catch {
    return false;
  }
}
