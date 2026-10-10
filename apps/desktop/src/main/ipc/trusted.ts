import { pathToFileURL } from 'node:url';
import type { RendererEntry } from '../paths';

export function isTrustedRendererUrl(url: string, entry: RendererEntry): boolean {
  if (url === '') return false;
  try {
    if (entry.kind === 'url') return new URL(url).origin === new URL(entry.url).origin;
    return url.split(/[?#]/)[0] === pathToFileURL(entry.path).href;
  } catch {
    return false;
  }
}
