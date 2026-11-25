import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { REVIEW } from './config-review.js';

/**
 * IDX-1166 lane B, shared since IDX-1366: the one rule for "is this path inside that folder". The host's review code
 * (`apps/host/src/review/safe-path.ts`) and the agents' own file requests (Gemini's ACP `fs/write_text_file`) both use it, so
 * a symlink, a `..` or a dangling link is judged the same way everywhere. Node only (it reads the disk).
 */

/** The folder with symlinks resolved (a folder that is itself a link is fine: it is where the chat works). */
export function realFolder(root: string): string {
  try { return realpathSync(resolve(root)); } catch { return resolve(root); }
}

/** `abs` is strictly below `root` (both already resolved). */
export const within = (root: string, abs: string): boolean => {
  const rel = relative(root, abs);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** The deepest directory above `abs` that exists, resolved, and the part of the path below it that does not exist yet. */
export function realAncestor(abs: string): { real: string; rest: string } {
  let dir = dirname(abs);
  for (let i = 0; i < REVIEW.host.maxAncestorWalk; i++) {
    try { return { real: realpathSync(dir), rest: relative(dir, abs) }; } catch { /* not there yet: look one level up */ }
    const up = dirname(dir);
    if (up === dir) return { real: dir, rest: relative(dir, abs) };
    dir = up;
  }
  return { real: dir, rest: relative(dir, abs) };
}

/** The first part of `rest` below `real` that is a symbolic link (a dangling one: a write would follow it), or null. */
export function linkBelow(real: string, rest: string): string | null {
  let cur = real;
  for (const seg of rest.split(sep)) {
    if (seg === '') continue;
    cur = join(cur, seg);
    try {
      if (lstatSync(cur).isSymbolicLink()) return cur;
    } catch {
      return null; // does not exist (yet): what lies below it does not either
    }
  }
  return null;
}

/**
 * IDX-1366: where an agent's file request really lands, if that is inside one of `roots`; else null. Unlike the review rule
 * a file that is itself a link is fine when its target is inside (CLAUDE.md -> AGENTS.md); a link that leads out, a dangling
 * link (the write would create its target wherever it points), `..`, a relative path or a NUL byte are refused.
 */
export function agentPathInside(roots: readonly string[], abs: string): string | null {
  if (typeof abs !== 'string' || abs === '' || abs.includes('\0') || !isAbsolute(abs)) return null;
  // IDX-1366 review P-1: `root/link/../x` normalises by name to `root/x`, but the OS follows `link` first. Only already-normal
  // paths are judged (no `.`, `..` or `//`); Gemini always sends normal ones. A missing tail is then judged by the real path
  // of its deepest existing folder, and no part of the tail may be a link.
  if (normalize(abs) !== abs) return null;
  // A root is resolved like the target: through its deepest existing folder, so `/tmp/x` (missing) and `/private/tmp/x/f` agree.
  const realRoot = (r: string): string => {
    try { return realpathSync(resolve(r)); } catch { const { real, rest } = realAncestor(resolve(r)); return join(real, rest); }
  };
  const bases = roots.filter((r) => typeof r === 'string' && r !== '' && isAbsolute(r)).map(realRoot);
  if (bases.length === 0) return null;
  let target: string;
  try {
    target = realpathSync(abs);
  } catch {
    const { real, rest } = realAncestor(abs);
    if (linkBelow(real, rest) !== null) return null;
    target = join(real, rest);
  }
  return bases.some((b) => within(b, target)) ? target : null;
}

/** IDX-1366: an id an agent CLI or the window hands us (session, conversation) before it becomes a folder or file name. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
export const isSafeId = (id: unknown): id is string => typeof id === 'string' && SAFE_ID.test(id);

/** IDX-1366: one directory name another program wrote (a registry slug, a listing): never `.`/`..`, a separator, a NUL or overlong. */
export const isSafeSegment = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s.length <= 255 && s !== '.' && s !== '..' && !/[/\\\0]/.test(s);

/** `join(root, ...parts)` only when the result is still strictly below `root` (by name; no disk access), else null. */
export function joinInside(root: string, ...parts: string[]): string | null {
  const base = resolve(root);
  const full = resolve(base, ...parts);
  return within(base, full) ? full : null;
}

/** Folders a link may never lead to: system areas (and everything in them). `/Volumes` itself too, but not a drive under it. */
export const LINK_SYSTEM_ROOTS: readonly string[] = ['/System', '/Library', '/private', '/etc', '/usr', '/bin', '/sbin', '/var', '/dev', '/cores', '/opt', '/Applications'];
/** Top-level home folders that hold app data or personal files rather than code (the phone list never offers them either). */
export const HOME_APP_DATA: ReadonlySet<string> = new Set(['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public']);
/** Synced drives that live under `~/Library` but hold the person's own files (Dropbox, Google Drive, OneDrive, iCloud Drive). */
const HOME_SYNCED: readonly (readonly string[])[] = [['Library', 'CloudStorage'], ['Library', 'Mobile Documents', 'com~apple~CloudDocs']];

/**
 * IDX-1366 review P-4/P-5: may IDX follow a link whose real target is `target` while browsing `guarded` (the folders being listed or
 * searched)? A security fix keeps every ability, so links to other code (an external drive, a synced drive) are followed; links to
 * `/`, the home folder, anything at or above `guarded`, system folders, `/Volumes` itself, hidden home folders (`~/.ssh`, `~/.gemini`)
 * and app-data home folders (`~/Library`, `~/Documents` ...) are not. Pure: `target`, `guarded` and `home` are already real paths.
 */
export function safeLinkTarget(target: string, guarded: readonly string[], home: string, systemRoots: readonly string[] = LINK_SYSTEM_ROOTS): boolean {
  if (typeof target !== 'string' || !isAbsolute(target) || target.includes('\0')) return false;
  const t = resolve(target);
  if (t === sep) return false;
  for (const g of [...guarded, home]) {
    const gg = resolve(g);
    if (t === gg || within(t, gg)) return false;
  }
  for (const s of systemRoots) if (t === s || within(s, t)) return false;
  if (t === '/Volumes') return false;
  const h = resolve(home);
  if (within(h, t)) {
    const segs = relative(h, t).split(sep);
    const first = segs[0] ?? '';
    if (first.startsWith('.')) return false;
    if (HOME_APP_DATA.has(first)) {
      const synced = HOME_SYNCED.some((pre) => segs.length > pre.length && pre.every((x, i) => segs[i] === x));
      if (!synced) return false;
    }
  }
  return true;
}

/**
 * IDX-1417 (security audit IDX-1411 finding 1): what an automatic "Accept edits" answer may cover. Edits-only promises to ask
 * for "anything outside the project", so a driver that answers an edit request itself (Cursor, the ACP harness: Kimi, OpenCode,
 * DSH, added ACP CLIs; Grok) does so only when EVERY path is known, really inside the chat folder (links resolved, `..` refused)
 * and not one of these: Git internals and hooks, an agent CLI's own settings, hooks and agents, secrets, shell start-up files,
 * CI workflows, editor tasks that run code, and app data. Anything else becomes a normal card the host judges.
 * Matched case-insensitively against the path below the chat folder (the Mac's folders ignore case).
 */
export const EDIT_SENSITIVE: readonly RegExp[] = [
  /(^|\/)\.git(\/|$)/, /(^|\/)\.husky(\/|$)/, /(^|\/)\.githooks(\/|$)/, /(^|\/)\.?lefthook(-local)?(\.ya?ml|\.json|\/|$)/, /(^|\/)\.pre-commit-config\.ya?ml$/,
  /(^|\/)\.(claude|codex|gemini|cursor|grok|kimi|opencode|agents|continue|windsurf|roo|clinerules)(\/|$)/, /(^|\/)(agents|claude|claude\.local|gemini)\.md$/,
  /(^|\/)opencode\.jsonc?$/, /(^|\/)\.claude\.json$/, /(^|\/)\.?mise(\.local)?\.toml$/, /(^|\/)\.tool-versions$/, /(^|\/)\.mcp\.json$/, /(^|\/)\.cursorrules$/, /(^|\/)\.windsurfrules$/, /(^|\/)\.envrc$/, /(^|\/)\.yarnrc(\.ya?ml)?$/,
  /(^|\/)\.(ssh|aws|gnupg|kube|docker)(\/|$)/, /(^|\/)\.env(\.|$)/, /(^|\/)\.(npmrc|netrc|pypirc|git-credentials|gitconfig)$/,
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/, /\.(pem|key|p12|keychain(-db)?)$/,
  /(^|\/)\.(zsh|bash)(rc|env|_profile|_login|_logout)$/, /(^|\/)\.(zprofile|zlogin|zlogout|zshenv|profile)$/, /(^|\/)\.config\/fish\//,
  /(^|\/)\.github\/(workflows\/|actions\/|copilot-instructions\.md$)/, /(^|\/)\.(vscode|idea|zed)\//, /(^|\/)\.devcontainer(\/|\.json$)/,
  /(^|\/)\.local\/bin\//, /(^|\/)\.config\//, /(^|\/)library(\/|$)/,
];

/** True when `rel` (a path below the chat folder) is one an automatic Edits-only answer never covers. */
export const sensitiveEditPath = (rel: string): boolean => {
  // NFKC first: APFS folds `ſ` (U+017F) to `s` and the Kelvin sign to `k`, JS toLowerCase does not (review of IDX-1417).
  const p = rel.split(sep).join('/').normalize('NFKC').toLowerCase();
  return EDIT_SENSITIVE.some((re) => re.test(p));
};

/** Keys of a tool call's raw input that name a file it changes (ACP CLIs differ: `path`, `file_path`, a move's `destination`...). */
const EDIT_INPUT_KEYS = ['path', 'file_path', 'filePath', 'file', 'filename', 'target', 'target_file', 'targetFile', 'destination', 'dest', 'new_path', 'newPath', 'old_path', 'oldPath', 'from', 'to', 'source', 'paths', 'files'];

/** Every path one ACP tool call names: diff paths, locations and the raw input's path-like fields (a move's target included). */
export function editPathsOf(...calls: readonly ({ content?: readonly unknown[] | undefined; locations?: readonly unknown[] | undefined; rawInput?: unknown } | undefined)[]): string[] {
  const out: string[] = [];
  const add = (v: unknown, depth = 0): void => {
    if (typeof v === 'string') { if (v !== '') out.push(v); }
    else if (Array.isArray(v)) { for (const x of v) add(x, depth); }
    else if (v && typeof v === 'object' && depth < 3) for (const k of EDIT_INPUT_KEYS) add((v as Record<string, unknown>)[k], depth + 1);
  };
  // A patch names its files in its text (`*** Update File: x`, `+++ b/x`): every one counts.
  const fromPatch = (text: unknown): void => {
    if (typeof text !== 'string') return;
    for (const m of text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$|^(?:\+\+\+|---) (?:[ab]\/)?(.+)$/gm)) {
      const f = (m[1] ?? m[2] ?? m[3] ?? '').trim();
      if (f !== '' && f !== '/dev/null') out.push(f);
    }
  };
  for (const t of calls) {
    if (!t) continue;
    for (const c of t.content ?? []) if (c && typeof c === 'object' && (c as { type?: unknown }).type === 'diff') add((c as { path?: unknown }).path);
    for (const l of t.locations ?? []) if (l && typeof l === 'object') add((l as { path?: unknown }).path);
    const raw = t.rawInput;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const k of EDIT_INPUT_KEYS) add((raw as Record<string, unknown>)[k]);
      for (const k of ['patch', 'patchText', 'patch_text', 'diff', 'input']) fromPatch((raw as Record<string, unknown>)[k]);
    }
  }
  return [...new Set(out)];
}

/** An automatic Edits-only answer covers `paths` only when there is at least one and every one is inside `cwd` and not sensitive. */
export function editsAutoAllowed(cwd: string, paths: readonly string[]): boolean {
  if (typeof cwd !== 'string' || cwd === '' || !isAbsolute(cwd) || paths.length === 0) return false;
  const root = realFolder(cwd);
  return paths.every((p) => {
    // `~` is not expanded here but some CLIs expand it (Kimi): a path that starts with it is never automatic.
    if (typeof p !== 'string' || p === '' || p.includes('\0') || p.startsWith('~')) return false;
    // Joined by text, not resolved: agentPathInside refuses a path that is not already normal (`a/link/../x` is followed by the OS).
    const abs = isAbsolute(p) ? p : `${cwd.replace(/\/+$/, '')}/${p.replace(/^(\.\/)+/, '')}`;
    const target = agentPathInside([cwd], abs);
    return target !== null && !sensitiveEditPath(relative(root, target)) && !sensitiveEditPath(relative(resolve(cwd), abs));
  });
}
