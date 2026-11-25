import { basename, dirname, extname, sep } from 'node:path';
import { OPEN_PATH_SAFETY } from '@idx/protocol/config-desktop';

/**
 * IDX-1333 (security review 22 Nov, finding 4): `shell.openPath` RUNS an app bundle, an installer or a script on macOS. Every
 * request from the app to open a path outside it comes through here first: `open` hands the resolved path to the OS, `reveal`
 * shows it in Finder (`showItemInFolder`) and runs nothing, `missing` opens nothing. IDX-1410: `text` is a plain text file with no app of its
 * own (`.output`, `.log`, no extension): it opens in the default text editor, so macOS never asks which app to use.
 */
export type OpenDecision = { kind: 'open'; path: string } | { kind: 'text'; path: string } | { kind: 'reveal'; path: string } | { kind: 'missing' };

export interface OpenGuardDeps {
  /** Resolves every symlink (fs.realpath); throws when the path is not there. */
  realpath(p: string): Promise<string>;
  /** stat after symlinks; null when it cannot be read. */
  stat(p: string): Promise<{ isFile: boolean; isDirectory: boolean; mode: number } | null>;
}

const RUNNABLE: ReadonlySet<string> = new Set(OPEN_PATH_SAFETY.runnableExtensions);
const DOCUMENT: ReadonlySet<string> = new Set(OPEN_PATH_SAFETY.documentExtensions);
const PLAIN_TEXT: ReadonlySet<string> = new Set(OPEN_PATH_SAFETY.plainTextExtensions);
const ANY_EXECUTE_BIT = 0o111;

const extOf = (p: string): string => extname(p).toLowerCase();

/** The outermost part of `p` (itself or an ancestor) whose name is runnable, e.g. `/x/Evil.app` for `/x/Evil.app/Contents/MacOS/evil`. */
export function runnableAncestor(p: string): string | null {
  const parts = p.split(sep);
  for (let i = 1; i < parts.length; i++) {
    if (RUNNABLE.has(extOf(parts[i]!))) return parts.slice(0, i + 1).join(sep) || sep;
  }
  return null;
}

/** A regular file with an execute bit and no document extension runs in Terminal when opened. */
export function isExecutableNonDocument(name: string, mode: number): boolean {
  return (mode & ANY_EXECUTE_BIT) !== 0 && !DOCUMENT.has(extOf(name));
}

/**
 * What opening `absPath` outside the app may do. `folders`: 'reveal' (default) shows any folder in Finder rather than opening it,
 * since a folder can be a package macOS launches; 'open' lets a plain, non-bundle folder open in Finder.
 */
export async function decideOpen(absPath: string, d: OpenGuardDeps, folders: 'reveal' | 'open' = 'reveal'): Promise<OpenDecision> {
  let real: string;
  try { real = await d.realpath(absPath); } catch { return { kind: 'missing' }; }
  // Both spellings are checked: a link named `x.app` and a link that points into `Evil.app` are each refused.
  const bundle = runnableAncestor(real) ?? (runnableAncestor(absPath) ? real : null);
  if (bundle) return { kind: 'reveal', path: bundle };
  const st = await d.stat(real);
  if (!st) return { kind: 'missing' };
  if (st.isDirectory) return folders === 'open' ? { kind: 'open', path: real } : { kind: 'reveal', path: real };
  if (!st.isFile) return { kind: 'reveal', path: real }; // sockets, devices, fifos: never handed to an app
  if (isExecutableNonDocument(basename(real), st.mode)) return { kind: 'reveal', path: real };
  if (PLAIN_TEXT.has(extOf(basename(real))) || PLAIN_TEXT.has(extOf(basename(absPath)))) return { kind: 'text', path: real };
  return { kind: 'open', path: real };
}

export interface GuardedOpenDeps extends OpenGuardDeps {
  openPath(p: string): Promise<boolean>;
  /** IDX-1410: opens a plain text file in the default text editor (macOS `open -t`). Absent off macOS: openPath is used. */
  openText?: ((p: string) => Promise<boolean>) | undefined;
  showItemInFolder(p: string): void;
}

/** Opens `absPath` with the OS only when decideOpen says so; otherwise reveals it in Finder. True when something was shown. */
export async function guardedOpenPath(absPath: string, d: GuardedOpenDeps, folders: 'reveal' | 'open' = 'reveal'): Promise<boolean> {
  const decision = await decideOpen(absPath, d, folders);
  if (decision.kind === 'missing') return false;
  if (decision.kind === 'reveal') { d.showItemInFolder(decision.path); return true; }
  if (decision.kind === 'text' && d.openText) return d.openText(absPath);
  // The path as asked: it was checked with every symlink resolved (resolving again here would not close a swap race either).
  return d.openPath(absPath);
}

/** The nearest existing folder at or above `absPath` (for a page that is gone). */
export function nearestExisting(absPath: string, exists: (p: string) => boolean): string {
  let near = dirname(absPath);
  while (near !== dirname(near) && !exists(near)) near = dirname(near);
  return near;
}
