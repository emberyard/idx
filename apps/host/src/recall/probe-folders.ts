import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { CODEX_CLI, CURSOR_CLI, GEMINI_CLI, GROK_CLI, KIMI_CLI, OPENCODE_CLI } from '@idx/protocol/config';
import { DATA_REMOVAL } from '@idx/protocol/config-desktop';

/**
 * IDX-1508: the model-list probes run `session/new` in `<data folder>/<cli>-probe`, and Gemini, Grok and Kimi save a session for every
 * call (measured 26 Nov 2026: 148, 88, 54). None of those CLIs documents a way to start a session without saving it, so the saved
 * sessions are left in the CLI's store (never deleted by the app) and kept out of Past chats here. A folder counts as a probe folder
 * when its name is one of the probe names AND its parent is an app data folder (it holds `idx.db`), so a person's own project that
 * happens to share the name is never hidden. Stable, Nightly and Dev all count, whichever app is running.
 */
const NAMES = new Set<string>([GEMINI_CLI, GROK_CLI, CURSOR_CLI, KIMI_CLI, CODEX_CLI, OPENCODE_CLI].map((c) => c.probeDirName));
const MARKER = DATA_REMOVAL.dataDirMarkers[0] ?? 'idx.db';
const cache = new Map<string, boolean>();

export function isProbeFolder(folder: string): boolean {
  if (!folder || !NAMES.has(basename(folder))) return false;
  const parent = dirname(folder);
  let hit = cache.get(parent);
  if (hit === undefined) { hit = existsSync(join(parent, MARKER)); cache.set(parent, hit); }
  return hit;
}
