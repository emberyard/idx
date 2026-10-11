import { readFileSync } from 'node:fs';
import { idxPathsFromRoot } from '@idx/protocol/config';

/** The host's pid from its lockfile (`<data>/host.json`), so the cleanup also outlasts a host IDX adopted at launch. */
export function hostPid(dataDir: string, read: (p: string) => string = (p) => readFileSync(p, 'utf8')): number | undefined {
  try {
    const pid = (JSON.parse(read(idxPathsFromRoot(dataDir).lockfile)) as { pid?: unknown }).pid;
    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}
