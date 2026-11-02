/**
 * Third-party notices (IDX-33), generated at build time from the production dependency tree.
 *
 * The tree is the one pnpm installed from `pnpm-lock.yaml` (`--frozen-lockfile`): starting at the `dependencies`
 * of the apps that ship (desktop main + host, renderer bundle), every package is resolved the way Node resolves it
 * from its real path in pnpm's virtual store, so each listed version is exactly the locked one. Dev dependencies
 * are never followed. Workspace packages (`@idx/*`) are ours: walked through, never listed. Electron ships as the
 * runtime although it is a dev dependency, so it is added explicitly.
 *
 * Plain Node (type-stripped TS): run by `scripts/third-party-notices.ts` on `pnpm build`. No TS-only syntax here.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface NoticeEntry {
  name: string;
  version: string;
  /** SPDX expression from package.json, or "Proprietary" / "Custom" for `SEE LICENSE IN …` packages. */
  license: string;
  /** Source repository (https), else homepage; '' when the package names neither. */
  repository: string;
  /** The package's own LICENSE / COPYING / NOTICE text, verbatim; '' when it ships none. */
  licenseText: string;
  /** `os-cpu` for a native per-platform package (e.g. `darwin-arm64`); only the build machine's variant is installed. */
  platform?: string;
}

export interface NoticesFile {
  /** Where the versions come from (for the reader; no timestamp so a rebuild never dirties the tree). */
  source: string;
  packages: NoticeEntry[];
}

interface PackageJson {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  licenses?: { type?: string }[];
  repository?: string | { url?: string };
  homepage?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
}

const WORKSPACE_SCOPE = '@idx/';
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

/**
 * Packages whose own licence file is present but whose package.json leaves `license` empty.
 * The SPDX id is the one that file states. Do not guess from the text for anything else.
 */
const LICENSE_OVERRIDES: Record<string, string> = {
  khroma: 'MIT',
};

const readJson = (file: string): PackageJson => JSON.parse(readFileSync(file, 'utf8')) as PackageJson;

/** Node resolution from a package's real directory: the nearest `node_modules/<name>` walking up. */
export function resolvePackageDir(fromDir: string, name: string): string | null {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return realpathSync(dirname(candidate));
    if (dirname(dir) === dir) return null;
  }
}

export function normaliseRepository(pkg: PackageJson): string {
  const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? '';
  let url = raw.trim();
  if (/^(github:)?[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url.replace(/^github:/, '')}`;
  url = url.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, '');
  return url || pkg.homepage || '';
}

export function licenseOf(pkg: PackageJson, text: string): string {
  const field = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? pkg.licenses?.map((l) => l.type).filter(Boolean).join(' OR ') ?? '';
  if (/^SEE LICEN[CS]E IN /i.test(field)) return /all rights reserved/i.test(text) ? 'Proprietary' : 'Custom';
  const known = pkg.name ? LICENSE_OVERRIDES[pkg.name] : undefined;
  if (!field.trim() && known) return known;
  return field;
}

function licenseText(dir: string): string {
  const files = readdirSync(dir).filter((n) => LICENSE_FILE.test(n)).sort();
  return files.map((n) => readFileSync(join(dir, n), 'utf8').trim()).join('\n\n');
}

export interface CollectOptions {
  /** Directories of the shipping workspace packages whose `dependencies` seed the walk. */
  roots: string[];
  /** Packages that ship but are not production dependencies (Electron), resolved from the first root. */
  extra: string[];
  /** IDX-670: bundled files that are not packages (fonts): listed as given, with the licence text found in `dir`. */
  vendored?: { name: string; version: string; license: string; repository: string; dir: string }[];
}

export function collectNotices({ roots, extra, vendored = [] }: CollectOptions): NoticesFile {
  const listed = new Map<string, NoticeEntry>();
  const visited = new Set<string>();
  const rootDirs = new Set(roots.map((r) => realpathSync(r)));
  const visit = (dir: string): void => {
    if (visited.has(dir)) return;
    visited.add(dir);
    const pkg = readJson(join(dir, 'package.json'));
    const name = pkg.name ?? '';
    if (!name.startsWith(WORKSPACE_SCOPE) && !rootDirs.has(dir)) {
      const text = licenseText(dir);
      const entry: NoticeEntry = { name, version: pkg.version ?? '', license: licenseOf(pkg, text), repository: normaliseRepository(pkg), licenseText: text };
      if (pkg.os?.length || pkg.cpu?.length) entry.platform = `${pkg.os?.join('+') ?? 'any'}-${pkg.cpu?.join('+') ?? 'any'}`;
      listed.set(`${name}@${pkg.version ?? ''}`, entry);
    }
    const deps = { ...pkg.optionalDependencies, ...pkg.dependencies };
    const opt = new Set(Object.keys(pkg.optionalDependencies ?? {}));
    for (const dep of Object.keys(deps).sort()) {
      const at = resolvePackageDir(dir, dep);
      if (at) visit(at);
      else if (!opt.has(dep)) throw new Error(`third-party notices: ${dep} (needed by ${name}) is not installed; run pnpm install`);
    }
  };
  for (const root of rootDirs) visit(root);
  for (const name of extra) {
    const at = roots[0] ? resolvePackageDir(realpathSync(roots[0]), name) : null;
    if (!at) throw new Error(`third-party notices: ${name} is not installed`);
    visit(at);
  }
  for (const v of vendored) {
    const text = licenseText(v.dir);
    if (!text) throw new Error(`third-party notices: ${v.name} ships without its licence text in ${v.dir}`);
    listed.set(`${v.name}@${v.version}`, { name: v.name, version: v.version, license: v.license, repository: v.repository, licenseText: text });
  }
  const packages = [...listed.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
  return { source: 'pnpm-lock.yaml (production dependencies of the desktop app, host and renderer, plus the Electron runtime)', packages };
}

/** Stable serialisation: identical trees produce identical bytes. */
/** The tree minus per-platform native packages, which differ between the Mac build and Linux CI by design. */
export const portableNotices = (file: NoticesFile): NoticesFile => ({ ...file, packages: file.packages.filter((p) => !p.platform) });

export const serialiseNotices = (file: NoticesFile): string => `${JSON.stringify(file, null, 1)}\n`;
