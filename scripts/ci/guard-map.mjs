// IDX-1188: cross-package guard tests. See scripts/ci/guard-map.json for what a guard is and why the map exists.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const GUARD_MAP_FILE = 'scripts/ci/guard-map.json';

export function loadGuardMap(root = '.') {
  const m = JSON.parse(readFileSync(join(root, GUARD_MAP_FILE), 'utf8'));
  if (!Array.isArray(m.guards)) throw new Error('guard map has no guards list');
  return m;
}

/** Workspace directory of a repo path: "apps/host/src/x.ts" -> "apps/host". */
export const packageDirOf = (p) => { const [a, b] = p.split('/'); return (a === 'apps' || a === 'packages') && b ? `${a}/${b}` : ''; };

// `dir/` = everything under it, `**/name` = a file of that name anywhere, otherwise the exact path.
const under = (file, scan) => (scan.startsWith('**/') ? file === scan.slice(3) || file.endsWith(scan.slice(2)) : scan.endsWith('/') ? file.startsWith(scan) : file === scan);

/**
 * Pure: the guard tests a pull request must run although their own package is not being tested.
 * files: changed repo paths; testedDirs: package directories whose whole suite already runs (apps/renderer ...).
 */
export function guardsFor(files, testedDirs, map) {
  const tested = new Set(testedDirs);
  return (map?.guards ?? [])
    .filter((g) => !tested.has(packageDirOf(g.test)) && g.scans.some((s) => files.some((f) => under(f, s))))
    .map((g) => g.test)
    .sort();
}

const READ = /\b(readFileSync|readdirSync|readFile|readdir|statSync|existsSync|globSync|createReadStream)\b|import\.meta\.glob/;

/**
 * Test files that read files and name another workspace package (or climb out of their package). Deliberately generous:
 * a hit that reads nothing of the other package goes in guard-map.json `notGuards` with a reason.
 */
export function crossPackageCandidates(root) {
  const skip = new Set(['node_modules', 'dist', 'release', 'ios', 'android', 'out']);
  const walk = (d) => readdirSync(d).flatMap((n) => {
    if (skip.has(n) || n.startsWith('.')) return [];
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const pkgs = [];
  for (const g of ['apps', 'packages']) for (const n of readdirSync(join(root, g))) if (existsSync(join(root, g, n, 'package.json'))) pkgs.push(`${g}/${n}`);
  const out = [];
  for (const pk of pkgs) {
    for (const f of walk(join(root, pk))) {
      if (!/\.test\.(ts|tsx|mjs)$/.test(f)) continue;
      const t = readFileSync(f, 'utf8');
      if (!READ.test(t)) continue;
      const others = pkgs.filter((o) => {
        if (o === pk) return false;
        const short = o.split('/')[1];
        return t.includes(`${o}/`) || t.includes(`'${o}'`) || (new RegExp(`['"\`]${short}['"\`/]`).test(t) && /join\(|resolve\(|URL\(/.test(t));
      });
      const hops = /\.\.[/'"`, ]+\.\.[/'"`, ]+\.\.[/'"`, ]+\.\./.test(t);
      if (others.length || hops) out.push(relative(root, f));
    }
  }
  return out.sort();
}
