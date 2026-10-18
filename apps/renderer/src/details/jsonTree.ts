/** ticket 265: helpers for the JSON tree. Pure. A path reads like `$.items[2].name` and is what "Copy path" copies. */
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export const isContainer = (v: unknown): v is Json[] | { [k: string]: Json } => typeof v === 'object' && v !== null;
const IDENT = /^[A-Za-z_$][\w$]*$/;
export const childPath = (parent: string, key: string | number): string =>
  typeof key === 'number' ? `${parent}[${key}]` : IDENT.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;

export function entriesOf(v: Json[] | { [k: string]: Json }): [string | number, Json][] {
  return Array.isArray(v) ? v.map((x, i) => [i, x]) : Object.entries(v);
}

export const summary = (v: Json): string => (Array.isArray(v) ? `[${v.length}]` : isContainer(v) ? `{${Object.keys(v).length}}` : '');

const text = (v: Json): string => (typeof v === 'string' ? v : String(v));

/**
 * Paths of every node that matches `query` (a key or a value, any case) and of all its ancestors, so the tree can show only the
 * matching branches, open. Empty when the query is blank.
 */
export function matchPaths(root: Json, query: string): Set<string> {
  const q = query.trim().toLowerCase();
  const hits = new Set<string>();
  if (!q) return hits;
  const walk = (v: Json, path: string, key: string | number | null): boolean => {
    let hit = key !== null && String(key).toLowerCase().includes(q);
    if (isContainer(v)) {
      for (const [k, child] of entriesOf(v)) if (walk(child, childPath(path, k), k)) hit = true;
    } else if (text(v).toLowerCase().includes(q)) hit = true;
    if (hit) hits.add(path);
    return hit;
  };
  walk(root, '$', null);
  return hits;
}
