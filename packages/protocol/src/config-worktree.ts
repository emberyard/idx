/**
 * Ticket 625: a copy of the project per chat (a git worktree), the branch badge, the one setup command, and safe delete.
 * Words and numbers live here. The Labs row is `WORKTREE_TASK.labId` in config.ts (`chats.worktree-per-task`), ships On.
 */
import { CHAT_SURFACE } from './config-chatstd.js';

export const WORKTREE_TASK = {
  labId: 'chats.worktree-per-task',
  /** Copies live under the data folder, never inside the project. */
  folder: 'chat-copies',
  /** ticket 1968: what git does not hold is moved here before a copy is removed. */
  keepFolder: 'copy-keep',
  /** Installs and caches a command rebuilds: the only ignored folders not kept. */
  rebuiltNames: ['node_modules', '.next', '.turbo'] as readonly string[],
  branchPrefix: 'idx/',
  /** Characters of the session id kept in the branch name. */
  branchSlugChars: 12,
  /** Git's error text kept when a command fails. */
  gitErrorChars: 500,
  /** How long a badge read is reused. */
  cacheMs: 5_000,
  /** ticket 1867: an empty index.lock in a copy older than this, with no git process there, is left over from a cut-off git. */
  staleLockMs: 60 * 60_000,
  gitTimeoutMs: 8_000,
  maxBufferBytes: 16_000_000,
  /** Undo after removing a copy. */
  undoMs: 10 * 60 * 1000,
  /** The setup command is one line. */
  commandMax: 200,
  setupTimeoutMs: 120_000,
  /** Output kept on the Worked row (the tail, if it is longer). */
  outputChars: 8_000,
  /** Badge reads at once. */
  maxBadges: 40,
  /** A chat copy unused this long can offer to drop dependency installs and build output. */
  idleDays: 14,
  /** Folder names that are installs or build output. Source and git are never in this list. */
  reclaimNames: ['node_modules', 'dist', 'build', 'out', '.next', 'coverage', '.turbo'] as readonly string[],
  /** How deep a copy is walked looking for those folders. */
  reclaimDepth: 8,
  /** Conflict files named in one prompt. */
  maxConflictFiles: 40,
  /** Bytes of one conflicted file read for a marker count. */
  conflictReadBytes: 200_000,
  toolName: 'Setup',
  wipMessage: 'Saved before removing this copy',
  gitIdentity: ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'] as readonly string[],
  bring: {
    mergeMessage: (branch: string) => `Bring in changes from ${branch}`,
    noCopy: 'That helper has no copy to bring in.',
    working: 'The helper is still working or waiting on you. Bring its changes in when it is done.',
    protectedTarget: (branch: string) => `Nothing was saved to ${branch}, which is protected. Apply as unsaved changes, or use a new branch.`,
    applyUnsaved: 'Apply as unsaved changes',
    appliedUnsaved: (n: number, branch: string) => (n === 0 ? `Nothing new in ${branch}. Nothing was committed.` : n === 1 ? `Applied 1 file from ${branch} as unsaved work. Nothing was committed.` : `Applied ${n} files from ${branch} as unsaved work. Nothing was committed.`),
    detached: 'This folder is not on a branch. Switch to a branch first.',
    busy: 'This folder is in the middle of combining changes. Finish or cancel that first.',
    dirty: (files: string[]) => `Unsaved changes in ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''} would be overwritten. Save or set them aside first. Nothing was changed.`,
    conflict: (files: string[]) => `These files conflict: ${files.slice(0, 8).join(', ')}${files.length > 8 ? ` and ${files.length - 8} more` : ''}. Nothing was changed.`,
    failed: 'Could not bring the changes in. Nothing was changed.',
    badName: (path: string) => `${path} cannot be applied under that name. Nothing was changed.`,
    partly: 'Only some changes were applied. The copy is kept.',
    done: (n: number, branch: string) => (n === 0 ? `Nothing new in ${branch}.` : n === 1 ? `Brought in 1 file from ${branch}.` : `Brought in ${n} files from ${branch}.`),
    alreadyIn: (branch: string) => `${branch} is already in this folder.`,
  },
  copy: {
    setupMenu: 'Setup command…',
    setupTitle: 'Setup command',
    setupHelp: 'One line, run once in a new copy when a chat starts there. For example: pnpm install. A failure is noted and the chat still starts.',
    setupPlaceholder: 'pnpm install',
    setupSave: 'Save',
    setupReset: 'Reset',
    remove: 'Remove this copy',
    removeTitle: 'Remove this copy',
    removeHelp: 'Your changes are saved first, ignored files too. You can undo for 10 minutes.',
    removeConfirm: 'Remove copy',
    cancel: 'Cancel',
    working: 'A chat in this copy is working or waiting on you, so it stays.',
    nothingExtra: 'Nothing unsaved, and nothing unpushed.',
    uncommitted: 'Unsaved',
    unpushed: 'Not pushed',
    removed: 'Copy removed. The branch stays.',
    undo: 'Undo',
    undoFailed: 'Could not put the copy back',
    notACopy: 'This chat has no copy to remove.',
    /** ticket 1925: a retry found a copy that was only half made. */
    halfMade: 'The copy was only half made.',
    off: 'Copies are off in Settings.',
    saveFailed: 'Could not save the work in this copy, so it was not removed.',
    keepFailed: 'Could not keep the ignored files, so the copy stays.',
    ownGit: (folder: string) => `${folder} has its own git folder, so the copy stays.`,
    ahead: (n: number) => `${n} ahead`,
    behind: (n: number) => `${n} behind`,
    dirty: 'unsaved',
    clean: 'clean',
    inProjectFolder: 'working in the project folder',
    setupRow: 'Setup',
    setupFailed: 'Setup failed. The chat still started.',
    resolveWith: (cli: string) => `Resolve with ${cli}`,
    resolveLead: 'These files have merge conflicts:',
    markers: (n: number) => (n === 1 ? '1 conflict marker' : `${n} conflict markers`),
    resolveAsk: 'Fix the clashes, keep both changes, run the tests.',
    copiesTitle: 'Chat copies',
    copiesEmpty: 'No chat copies.',
    copiesRecent: 'Used recently',
    reclaim: 'Reclaim disk space',
    reclaimWould: (size: string) => `Would free ${size}`,
    reclaimTitle: 'Reclaim disk space',
    reclaimHelp: 'This removes dependency installs and build output only. Source and git stay.',
    reclaimConfirm: 'Remove these folders',
    reclaimFreed: (size: string) => `Freed ${size}`,
    reclaimNone: 'Nothing to remove.',
    reclaimBusy: 'This copy was used recently, so it stays.',
    reclaimMismatch: 'The folders changed. Look again before removing anything.',
  },
  /** What a new copy brings over from the folder it was made from, besides the last commit. */
  seed: {
    includeFile: '.idx/copy-include',
    /** Used when the project has no include file. `.env.*` does not match `.environment`. */
    defaults: ['.env', '.env.*'] as readonly string[],
    /** Extra bytes (untracked and ignored files, then tracked edits) before a file is left out. */
    maxBytes: 64 * 1024 * 1024,
    maxFiles: 4000,
    /** Files counted when measuring a copy for the list. The size then says it is partial. */
    measureFiles: 8000,
    walkDepth: 8,
    maxPatterns: 40,
    patternChars: 160,
    noteTitle: 'Copy',
    overCap: (n: number, cap: string, names: readonly string[]) => (n === 1
      ? `${names[0] ?? 'One file'} is over the ${cap} copy limit, so it was left out.`
      : `${n} files are over the ${cap} copy limit, so they were left out${names.length > 0 ? `: ${names.slice(0, 3).join(', ')}` : ''}${n > 3 ? ` and ${n - 3} more` : ''}.`),
    tooMany: 'Some files were left out. A copy brings in a few thousand files at a time.',
    badPattern: 'One pattern per line. No blank names, no .., and no full paths.',
    includeTitle: 'Files a copy brings in',
    includeHelp: 'Ignored files that match a line are copied too. .env is included until you change this. Installs and build output stay out unless a line names them.',
    includeSave: 'Save',
    includeMenu: 'Files a copy brings in\u2026',
    includePlaceholder: '.env\n.env.*',
  },
  /** Where a new chat works. Unset stays the Labs default (an own copy when that switch is on). */
  choice: {
    label: 'Where this chat works',
    copy: 'Own working copy',
    folder: 'Work in the project folder',
    copyHint: 'A separate folder with this chat\'s files.',
    folderHint: 'Edits land in the project folder.',
  },
  /** Finished and idle copies leave after this many days. 0 keeps them. */
  keep: {
    defaultDays: 14,
    minDays: 0,
    maxDays: 365,
    everyMs: 6 * 60 * 60 * 1000,
    label: 'Remove finished copies after',
    help: 'Idle copies go away too. 0 keeps them. A working chat stays.',
    days: 'days',
    never: 'Never',
    ageUnused: 'Not used yet',
    remove: 'Remove',
    removeTitle: 'Remove this copy',
    removeHelp: 'Your changes are saved first. The branch stays.',
    removeConfirm: 'Remove',
    sizePartial: 'or more',
  },
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when a copy's last use is at least `idleDays` ago (`usedAt` 0 counts as never). */
export function copyIsIdle(usedAt: number, now: number): boolean {
  if (usedAt <= 0) return true;
  return now - usedAt >= WORKTREE_TASK.idleDays * DAY_MS;
}

/** A short size, for the reclaim button and the line after it runs. */
export function byteText(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Math.max(0, n);
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  const shown = i === 0 || Number.isInteger(value) ? String(Math.round(value)) : (value >= 10 ? value.toFixed(0) : value.toFixed(1));
  return `${shown} ${units[i]}`;
}

/** The message-box text for a conflicted copy. It names each file and how many conflict markers it holds. */
export function resolvePrompt(files: readonly { path: string; markers: number }[]): string {
  const lines = files.slice(0, WORKTREE_TASK.maxConflictFiles).map((f) => `- ${f.path} (${WORKTREE_TASK.copy.markers(f.markers)})`);
  return [WORKTREE_TASK.copy.resolveLead, '', ...lines, '', WORKTREE_TASK.copy.resolveAsk].join('\n');
}

/** The short badge line: name, clean or unsaved, ahead and behind when git knows. */
export function branchBadgeText(b: { branch: string; dirty: boolean; ahead: number | null; behind: number | null }): string {
  const bits = [b.branch, b.dirty ? WORKTREE_TASK.copy.dirty : WORKTREE_TASK.copy.clean];
  if (b.ahead) bits.push(WORKTREE_TASK.copy.ahead(b.ahead));
  if (b.behind) bits.push(WORKTREE_TASK.copy.behind(b.behind));
  return bits.join(' · ');
}

/**
 * Whether this chat should get a copy. A worker always does. A chat the person starts stays in the
 * project folder until they choose a copy (`CHAT_SURFACE.defaultOwnCopy`). An explicit choice wins.
 */
export function copyWanted(p: { ownCopy?: boolean | undefined; remembered?: boolean | undefined; worker: boolean }): boolean {
  if (p.worker) return true;
  const own = p.ownCopy ?? p.remembered;
  if (own === undefined) return CHAT_SURFACE.defaultOwnCopy;
  return own;
}

/** One pattern per line. `#` comments and blank lines are skipped. `..`, absolute paths and `.git` are refused. */
export function parseIncludeText(raw: string): { ok: true; patterns: string[] } | { ok: false; reason: string } {
  const patterns: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (t === '' || t.startsWith('#')) continue;
    if (t.length > WORKTREE_TASK.seed.patternChars || /[\0\\]/.test(t) || t.startsWith('/') || t.startsWith('~') || /^[a-zA-Z]:/.test(t)) {
      return { ok: false, reason: WORKTREE_TASK.seed.badPattern };
    }
    const parts = t.split('/');
    if (parts.some((p) => p === '' || p === '.' || p === '..' || p === '.git')) return { ok: false, reason: WORKTREE_TASK.seed.badPattern };
    patterns.push(t);
    if (patterns.length > WORKTREE_TASK.seed.maxPatterns) return { ok: false, reason: WORKTREE_TASK.seed.badPattern };
  }
  return { ok: true, patterns };
}

/** The saved list, or the defaults when the project has no file. A file that does not parse also uses the defaults. */
export function effectivePatterns(text: string | null): readonly string[] {
  if (text === null) return WORKTREE_TASK.seed.defaults;
  const parsed = parseIncludeText(text);
  return parsed.ok ? parsed.patterns : WORKTREE_TASK.seed.defaults;
}

/** A relative path with no `..` and no `.git`. A trailing slash is dropped. Null when it must not be copied. */
export function safeCopyRel(rel: string): string | null {
  const n = rel.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!n || n.startsWith('/') || n.includes('\0')) return null;
  const parts = n.split('/');
  if (parts.some((p) => p === '' || p === '..' || p === '.git')) return null;
  return parts.join('/');
}

function segmentMatch(text: string, part: string): boolean {
  let re = '^';
  for (const c of part) {
    if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${re}$`).test(text);
}

function globMatch(path: string, pattern: string): boolean {
  const pp = pattern.split('/');
  const ss = path.split('/');
  const rec = (pi: number, si: number): boolean => {
    if (pi === pp.length) return si === ss.length;
    const part = pp[pi]!;
    if (part === '**') {
      if (pi === pp.length - 1) return true;
      for (let k = si; k <= ss.length; k++) if (rec(pi + 1, k)) return true;
      return false;
    }
    if (si >= ss.length) return false;
    if (!segmentMatch(ss[si]!, part)) return false;
    return rec(pi + 1, si + 1);
  };
  return rec(0, 0);
}

/** No slash: the file name. A slash: the path from the project root. `*` stays in one segment; `**` crosses segments. */
export function pathMatches(rel: string, pattern: string): boolean {
  const path = rel.replace(/^\.\//, '').replace(/\/+$/, '');
  const p = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!p.includes('/')) return segmentMatch(path.split('/').pop() ?? path, p);
  return globMatch(path, p);
}

/** True when `pattern` asks to enter this skip directory (an install or build folder). */
export function patternNamesDir(pattern: string, dir: string): boolean {
  const p = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!p.includes('/')) return false;
  if (p === dir || p.startsWith(`${dir}/`)) return true;
  const segs = p.split('/');
  const name = dir.split('/').pop() ?? dir;
  const idx = segs.indexOf(name);
  if (idx <= 0) return false;
  const prefix = segs.slice(0, idx);
  if (prefix.every((s) => s === '**')) return true;
  const parent = dir.split('/').slice(0, -1).join('/');
  return prefix.join('/') === parent;
}

const SKIP_NAMES = new Set<string>(WORKTREE_TASK.reclaimNames);

/** An install or build directory, unless a pattern names that directory. */
export function skipDirectory(name: string, relDir: string, patterns: readonly string[]): boolean {
  if (!SKIP_NAMES.has(name)) return false;
  const dir = relDir ? `${relDir}/${name}` : name;
  return !patterns.some((p) => patternNamesDir(p, dir));
}

/** True when any parent directory is an install or build folder the patterns do not name. */
export function skippedPath(rel: string, patterns: readonly string[]): boolean {
  const parts = rel.split('/').filter(Boolean);
  let acc = '';
  for (const name of parts) {
    if (skipDirectory(name, acc, patterns)) return true;
    acc = acc ? `${acc}/${name}` : name;
  }
  return false;
}

/** Empty, or one line inside the limit. A newline is refused. */
export function setupCommand(raw: string): { ok: true; command: string } | { ok: false; reason: string } {
  const command = raw.trim();
  if (command === '') return { ok: true, command: '' };
  if (command.length > WORKTREE_TASK.commandMax) return { ok: false, reason: `Keep it to ${WORKTREE_TASK.commandMax} characters.` };
  if (/[\r\n\0]/.test(command)) return { ok: false, reason: 'One line.' };
  return { ok: true, command };
}
