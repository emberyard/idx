import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_PERMISSIONS, HEADLESS } from '@idx/protocol/config';

/**
 * IDX-701: this data folder's stable host id ("the machine is just a value"). Made once, owner-only, never changed;
 * a copied data folder keeps its id on purpose (it is the same host's data). A file that cannot be read gets a new id.
 */
export function loadHostId(root: string): string {
  const file = join(root, HEADLESS.hostIdFile);
  try {
    const id = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f-]{36}$/.test(id)) return id;
  } catch { /* first start */ }
  const id = randomUUID();
  writeFileSync(file, `${id}\n`, { mode: DATA_PERMISSIONS.fileMode });
  return id;
}
