import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SANDBOX_KEEP_DEFAULT_DIRS } from '@idx/protocol/config';

/** IDX-108: where Keep as project's folder dialog starts: ~/code (SANDBOX_KEEP_DEFAULT_DIRS) when it exists, else home. */
export function keepDefaultDir(home: string = homedir(), exists: (p: string) => boolean = (p) => {
  try { return statSync(p, { throwIfNoEntry: false })?.isDirectory() === true; } catch { return false; }
}): string {
  return SANDBOX_KEEP_DEFAULT_DIRS.map((d) => join(home, d)).find((p) => { try { return exists(p); } catch { return false; } }) ?? home;
}
