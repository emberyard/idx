import { existsSync as nodeExists } from 'node:fs';
import { join, sep } from 'node:path';
import type { CliLoaded, LoadedItem, LoadedKind } from '@idx/protocol/schemas';

/**
 * IDX-239: give the items of a Claude "what it loaded" answer the file they came from, so "Open in editor" opens a real file. Only a file that
 * exists is named (the SDK says what is loaded, not where it lives): `<folder>/skills/<name>/SKILL.md`, `<folder>/commands/<name>.md`
 * (`a:b` is `a/b.md`) and `<folder>/agents/<name>.md`, first in the project's `.claude`, then in the account's config folder. A plugin's item
 * matches neither and keeps no path. Memory files already carry theirs; their scope is read from where they are.
 */
export function locateLoaded(
  loaded: CliLoaded, folders: { project: string; config: string }, exists: (p: string) => boolean = nodeExists,
): CliLoaded {
  const roots = [
    { scope: 'project' as const, dir: join(folders.project, '.claude') },
    { scope: 'user' as const, dir: folders.config },
  ];
  const candidates = (kind: LoadedKind, name: string): string[] => {
    const bare = name.replace(/^\//, '');
    const rel = bare.split(':').join('/');
    if (kind === 'skills') return [join('skills', bare, 'SKILL.md'), join('commands', `${rel}.md`)];
    if (kind === 'agents') return [join('agents', `${rel}.md`)];
    return [];
  };
  const within = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
  const place = (kind: LoadedKind, item: LoadedItem): LoadedItem => {
    if (item.path) {
      const root = roots.find((r) => within(item.path!, r.scope === 'project' ? folders.project : r.dir));
      return root ? { ...item, scope: root.scope } : item;
    }
    for (const root of roots) {
      for (const c of candidates(kind, item.name)) {
        // IDX-1366: `join` drops nothing but walks out with `..`; a NUL or an absolute-looking name is not a file of this folder.
        if (c.includes('\0')) continue;
        const path = join(root.dir, c);
        if (!within(path, root.dir) || path === root.dir) continue;
        if (exists(path)) return { ...item, path, scope: root.scope };
      }
    }
    return item;
  };
  return { ...loaded, groups: loaded.groups.map((g) => ({ ...g, items: g.items.map((i) => place(g.kind, i)) })) };
}
