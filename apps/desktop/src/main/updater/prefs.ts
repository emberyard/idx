import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { UPDATE_SKIPPED_KEY } from '@idx/protocol/config-desktop';

/** IDX-226: the version the user skipped, from the update prefs file; anything unreadable means "none skipped". */
export function readSkippedVersion(file: string): string | undefined {
  try {
    const v = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)[UPDATE_SKIPPED_KEY];
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Best effort: if the write fails the skip only lasts until the next launch. */
export function writeSkippedVersion(file: string, version: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ [UPDATE_SKIPPED_KEY]: version }, null, 2));
  } catch {
    // see above
  }
}
