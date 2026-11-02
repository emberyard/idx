/**
 * Ticket 625: a copy of the project per chat (a git worktree), the branch badge, the one setup command, and safe delete.
 * Words and numbers live here. The Labs row is `WORKTREE_TASK.labId` in config.ts (`chats.worktree-per-task`), ships On.
 */

export const WORKTREE_TASK = {
  labId: 'chats.worktree-per-task',
  /** Copies live under the data folder, never inside the project. */
  folder: 'chat-copies',
  branchPrefix: 'idx/',
  /** Characters of the session id kept in the branch name. */
  branchSlugChars: 12,
  /** Git's error text kept when a command fails. */
  gitErrorChars: 500,
  /** How long a badge read is reused. */
  cacheMs: 5_000,
  gitTimeoutMs: 8_000,
  maxBufferBytes: 1_000_000,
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
  copy: {
    setupMenu: 'Setup command…',
    setupTitle: 'Setup command',
    setupHelp: 'One line, run once in a new copy when a chat starts there. For example: pnpm install. A failure is noted and the chat still starts.',
    setupPlaceholder: 'pnpm install',
    setupSave: 'Save',
    setupReset: 'Reset',
    remove: 'Remove this copy',
    removeTitle: 'Remove this copy',
    removeHelp: 'Unsaved work is saved onto the branch first. The branch stays. You can undo this for 10 minutes.',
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
    off: 'Copies are off in Settings.',
    saveFailed: 'Could not save the work in this copy, so it was not removed.',
    ahead: (n: number) => `${n} ahead`,
    behind: (n: number) => `${n} behind`,
    dirty: 'unsaved',
    clean: 'clean',
    setupRow: 'Setup',
    setupFailed: 'Setup failed. The chat still started.',
    resolveWith: (cli: string) => `Resolve with ${cli}`,
    resolveLead: 'These files have merge conflicts:',
    markers: (n: number) => (n === 1 ? '1 conflict marker' : `${n} conflict markers`),
    resolveAsk: 'Resolve, keep both intents, run tests.',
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

/** Empty, or one line inside the limit. A newline is refused. */
export function setupCommand(raw: string): { ok: true; command: string } | { ok: false; reason: string } {
  const command = raw.trim();
  if (command === '') return { ok: true, command: '' };
  if (command.length > WORKTREE_TASK.commandMax) return { ok: false, reason: `Keep it to ${WORKTREE_TASK.commandMax} characters.` };
  if (/[\r\n\0]/.test(command)) return { ok: false, reason: 'One line.' };
  return { ok: true, command };
}
