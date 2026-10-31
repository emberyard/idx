// IDX-751: read packages/protocol/changelog.d/*.json. One file per PR, so the shared NEXT entry is never edited.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FRAGMENT_DIR = 'packages/protocol/changelog.d';

/** Every `*.json` in `dir`, sorted by ticket key (numeric). Missing directory = none. Throws on broken JSON. */
export function readFragments(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((name) => {
      const key = name.slice(0, -'.json'.length);
      let fragment;
      try { fragment = JSON.parse(readFileSync(join(dir, name), 'utf8')); }
      catch (e) { throw new Error(`${FRAGMENT_DIR}/${name} is not JSON: ${e instanceof Error ? e.message : e}`); }
      return { key, fragment };
    });
}
