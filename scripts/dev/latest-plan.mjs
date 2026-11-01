/**
 * Pure decisions for `pnpm dev:latest` (ticket 773). No git, no disk, no processes.
 * Backup names match the host: idx-<UTC stamp>-<reason>-v<schema>.db
 * Stamp is YYYYMMDDTHHMMSSMMM Z (ISO with - : and . removed).
 */

const NAME_RE = /^idx-(\d{8}T\d{9}Z)-(pre-migration|daily|manual|before-restore)-v(\d+)\.db$/;

export function parseBackupStamp(stamp) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(stamp);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]);
}

/** Newest matching backup by the stamp in the name. Non-matching names are ignored. */
export function pickNewestBackup(names) {
  let best = null;
  for (const name of names) {
    const m = NAME_RE.exec(name);
    if (!m) continue;
    const createdAt = parseBackupStamp(m[1]);
    if (createdAt == null) continue;
    if (!best || createdAt > best.createdAt || (createdAt === best.createdAt && name > best.name)) {
      best = { name, createdAt, reason: m[2], schema: Number(m[3]) };
    }
  }
  return best;
}

export function agePhrase(ageMs) {
  const ms = Math.max(0, ageMs);
  if (ms < 60_000) return 'just now';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(ms / 86_400_000)}d`;
}

/** Install when the lockfile hash differs from the hash recorded last run. A missing record installs. */
export function installNeeded(savedHash, nextHash) {
  if (!nextHash) return false;
  return savedHash !== nextHash;
}

/** A line from `ps` that is the dev-flavor app (never the installed app). */
export function devAppRunning(lines) {
  return lines.some((line) => {
    if (line.includes('IDX Dev')) return true;
    if (line.includes('Application Support/IDX-dev')) return true;
    return false;
  });
}

/** True when `path` is `dir` or a file inside it. */
export function pathInside(dir, path) {
  const root = dir.endsWith('/') ? dir : `${dir}/`;
  return path === dir || path.startsWith(root);
}

/**
 * Refusal rules. `writes` are paths the run would create or replace.
 * The real installed data folder is never a write target.
 */
export function refusal(input) {
  const reasons = [];
  if (input.worktreeExists && input.dirty) reasons.push('The dev:latest worktree has local changes. Nothing was switched.');
  if (input.worktreeExists && input.notAWorktree) reasons.push('The dev:latest folder exists and is not a git worktree. Nothing was changed.');
  if (input.withMyData && input.devRunning) reasons.push('The dev app is already running. Refusing to copy a backup over its data.');
  if (input.withMyData && !input.backup) reasons.push('No backup file in the installed app backups folder.');
  const real = input.realDataDir;
  if (real) {
    for (const w of input.writes ?? []) {
      if (pathInside(real, w)) reasons.push('Refusing to write inside the installed app data folder.');
    }
    if (input.devDataDir && pathInside(real, input.devDataDir)) reasons.push('The dev data dir is inside the installed app data folder.');
  }
  return { ok: reasons.length === 0, reasons };
}
