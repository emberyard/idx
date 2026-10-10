import { join } from 'node:path';
import { SCREENSHOT_EXTENSIONS } from '@idx/protocol/config-desktop';

export interface DirEntry { name: string; mtimeMs: number; isFile: boolean }

const IMAGE_RE = new RegExp(`\\.(${SCREENSHOT_EXTENSIONS.join('|')})$`, 'i');

/** Newest image file (by mtime) no older than maxAgeMs; hidden files (macOS writes `.Screenshot…` temp files) are skipped. */
export function pickNewestScreenshot(entries: readonly DirEntry[], now: number, maxAgeMs: number): string | null {
  let best: DirEntry | null = null;
  for (const entry of entries) {
    if (!entry.isFile || entry.name.startsWith('.') || !IMAGE_RE.test(entry.name)) continue;
    if (now - entry.mtimeMs > maxAgeMs) continue;
    if (!best || entry.mtimeMs > best.mtimeMs) best = entry;
  }
  return best?.name ?? null;
}

/** Output of `defaults read com.apple.screencapture location`. */
export function parseScreencaptureLocation(stdout: string, home: string): string | null {
  const raw = stdout.trim();
  if (raw === '') return null;
  return raw === '~' || raw.startsWith('~/') ? join(home, raw.slice(1)) : raw;
}

export interface ScreenshotDeps {
  /** Configured screenshot folder, or null when unset/unreadable. */
  readLocation(): Promise<string | null>;
  list(dir: string): Promise<DirEntry[]>;
  home: string;
  now(): number;
  maxAgeMs: number;
}

/** Absolute path of the newest recent screenshot, or null. Returns a path only, never file contents. */
export async function findLastScreenshot(d: ScreenshotDeps): Promise<string | null> {
  const dir = (await d.readLocation().catch(() => null)) ?? join(d.home, 'Desktop');
  try {
    const name = pickNewestScreenshot(await d.list(dir), d.now(), d.maxAgeMs);
    return name === null ? null : join(dir, name);
  } catch {
    return null;
  }
}
