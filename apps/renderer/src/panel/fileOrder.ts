import { FILES_NESTING, FILES_PANEL } from '#config';
import type { FileNode } from '../host/rpc';

/** Ticket 1789: how one folder's rows are ordered. Folders always come first, in every choice. */
export type FilesSort = (typeof FILES_PANEL.sortIds)[number];

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const extOf = (name: string): string => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; };

/**
 * The rows of one folder in the chosen order (folders first). Name: as the host listed them (it already puts folders first, then A to Z; nothing is
 * sorted twice). Type: by extension, then name. Modified: newest first, then name. A new array.
 */
export function sortNodes<T extends FileNode>(list: readonly T[], by: FilesSort): T[] {
  if (by === 'name') return [...list];
  const dirRank = (n: FileNode): number => (n.kind === 'dir' ? 0 : 1);
  const byName = (a: FileNode, b: FileNode): number => collator.compare(a.name, b.name);
  const cmp = (a: T, b: T): number => {
    if (dirRank(a) !== dirRank(b)) return dirRank(a) - dirRank(b);
    if (by === 'type' && a.kind !== 'dir') { const c = collator.compare(extOf(a.name), extOf(b.name)); if (c !== 0) return c; }
    if (by === 'modified') { const d = (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0); if (d !== 0) return d; }
    return byName(a, b);
  };
  return [...list].sort(cmp);
}

const esc = (s: string): string => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
/** A name pattern as a regular expression: `*` is any text, `${capture}` is the text the parent's star matched. */
const globOf = (g: string, capture: string): RegExp =>
  new RegExp(`^${g.split('${capture}').map((part) => part.split('*').map(esc).join('.*')).join(esc(capture))}$`, 'i');

/** What nests under a file called `name`: one matcher per child pattern of every rule whose parent pattern fits it (the parent's first `*` fills `${capture}`). */
function childMatchers(name: string): RegExp[] {
  const out: RegExp[] = [];
  for (const rule of FILES_NESTING.patterns) {
    const star = rule.parent.indexOf('*');
    const capture = star < 0
      ? (name.toLowerCase() === rule.parent.toLowerCase() ? '' : null)
      : new RegExp(`^${esc(rule.parent.slice(0, star))}(.+)${esc(rule.parent.slice(star + 1))}$`, 'i').exec(name)?.[1] ?? null;
    if (capture === null) continue;
    for (const c of rule.children) out.push(globOf(c, capture));
  }
  return out;
}

export interface Nested { node: FileNode; nested: FileNode[] }

/**
 * Ticket 1789: group a folder's FILES under a sibling that FILES_NESTING names as their parent (a lock file under package.json, x.test.ts under x.ts).
 * Folders, links and special files stay where they are, and so does a file that is itself a parent (no chains). The order of `list` is kept: a parent
 * keeps its place and its nested files keep their relative order. Off: every row stands alone.
 */
export function nestNodes(list: readonly FileNode[], on: boolean): Nested[] {
  if (!on) return list.map((node) => ({ node, nested: [] }));
  const files = list.filter((n) => n.kind === 'file' && !n.link);
  const parentOf = new Map<string, FileNode>();
  for (const p of files) {
    const ms = childMatchers(p.name);
    if (ms.length === 0) continue;
    for (const c of files) if (c !== p && !parentOf.has(c.path) && ms.some((m) => m.test(c.name))) parentOf.set(c.path, p);
  }
  const parents = new Set([...parentOf.values()].map((p) => p.path));
  for (const child of [...parentOf.keys()]) if (parents.has(child)) parentOf.delete(child);
  const kids = new Map<string, FileNode[]>();
  for (const n of list) { const p = parentOf.get(n.path); if (p) kids.set(p.path, [...(kids.get(p.path) ?? []), n]); }
  return list.filter((n) => !parentOf.has(n.path)).map((node) => ({ node, nested: kids.get(node.path) ?? [] }));
}
