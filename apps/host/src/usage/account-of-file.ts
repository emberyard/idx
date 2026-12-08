/**
 * IDX-1681: which Claude account a chat file belongs to. The folder list (profiles, then a `realpath` per folder) used to be rebuilt for every file a pass read.
 * It is now read once per `ttlMs` and every file is matched against that copy: a pass over thousands of changed files costs one list, not thousands of
 * `realpath` calls on the host's thread.
 */
export interface AccountFolder { folder: string; id: string; plan: string }

export function accountOfFileLookup(list: () => AccountFolder[], now: () => number, ttlMs = 10_000): (file: string) => { id: string; plan: string } | undefined {
  let at = -Infinity;
  let folders: Array<AccountFolder & { prefix: string }> = [];
  return (file) => {
    const t = now();
    if (t - at >= ttlMs || t < at) {
      folders = list().map((x) => ({ ...x, prefix: x.folder.endsWith('/') ? x.folder : `${x.folder}/` })).sort((x, y) => y.folder.length - x.folder.length);
      at = t;
    }
    const a = folders.find((x) => file.startsWith(x.prefix));
    return a ? { id: a.id, plan: a.plan } : undefined;
  };
}
