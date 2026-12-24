import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ENGINE_STAYS } from '@idx/protocol/config-engine';
import { NIGHTLY_CHANNEL, type NightlyAction, type NightlyBuildRef, type NightlyApplyFailure, type NightlyBuildInfo, type NightlyInfo, type NightlySeedRecord } from '@idx/protocol/config';

/**
 * IDX-1113 (21 Nov): the running Nightly app's side of the channel. The update script (`scripts/nightly/update.mjs` in the
 * build worktree) owns building, swapping and rolling back; this reads what it wrote, tells it whether a chat is running,
 * and starts it on request. Nothing here touches the stable app's folder.
 */

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; }
}

export function channelDir(home: string): string { return join(home, NIGHTLY_CHANNEL.dir); }

interface Manifest { sha?: string; staged?: NightlyBuildRef | null; previous?: NightlyBuildRef | null }

/** The build info the update script put into the bundle (inside the app folder since 21 Nov, so the signature covers it). */
export function nightlyBuildFile(o: { resourcesPath: string; appPath: string }): string | null {
  for (const f of [join(o.appPath, 'out', NIGHTLY_CHANNEL.buildInfoFile), join(o.resourcesPath, NIGHTLY_CHANNEL.buildInfoFile)]) if (existsSync(f)) return f;
  return null;
}

/** The build info on disk now. After a swap under an open app this is NOT the build that is running: main reads it once at start. */
export function readNightlyBuild(o: { resourcesPath: string; appPath: string }): NightlyBuildInfo | null {
  const file = nightlyBuildFile(o);
  return file ? readJson<NightlyBuildInfo>(file) : null;
}

/** `running` (ticket 1863): the build info main read when it started. `build` is then that, and a different one on disk is `swapped`. */
export function readNightlyInfo(o: { resourcesPath: string; appPath: string; home: string; userData: string; running?: NightlyBuildInfo | null }): NightlyInfo {
  const disk = readNightlyBuild(o);
  const build = o.running ?? disk;
  const swapped = o.running && disk && disk.sha !== o.running.sha ? { sha: disk.sha, builtAt: disk.builtAt, prs: disk.prs, ...(disk.buildOfDay === undefined ? {} : { buildOfDay: disk.buildOfDay }), ...(disk.baseVersion === undefined ? {} : { baseVersion: disk.baseVersion }) } : null;
  const m = readJson<Manifest>(join(channelDir(o.home), NIGHTLY_CHANNEL.manifestFile));
  const prevApp = join(channelDir(o.home), NIGHTLY_CHANNEL.previousDir);
  const staged = m?.staged && m.staged.sha !== (disk ?? build)?.sha ? m.staged : null;
  const previous = m?.previous && existsSync(prevApp) ? m.previous : null;
  return { build, ...(swapped ? { swapped } : {}), staged, previous, seed: readJson<NightlySeedRecord>(join(o.userData, NIGHTLY_CHANNEL.seedRecord)), applyFailed: applyFailure(o.home, staged?.sha) };
}

/** IDX-1363: the update script's last apply, when it was for this staged build and did not install it. */
export function applyFailure(home: string, stagedSha: string | undefined): NightlyApplyFailure | null {
  if (!stagedSha) return null;
  const r = readJson<{ sha?: string; at?: number; ok?: boolean; why?: string }>(join(channelDir(home), NIGHTLY_CHANNEL.applyResultFile));
  if (!r || r.ok !== false || r.sha !== stagedSha || typeof r.why !== 'string' || typeof r.at !== 'number') return null;
  return { sha: r.sha, at: r.at, why: r.why };
}

export interface Activity { pid: number; at: number; focused: boolean; lastFocusedAt: number; chats: number; jobs: number;
  /** IDX-1838: only while the engine may stay running: the build (full sha) that can be put in place without stopping the chats, or null. */
  keeps?: string | null }

/** IDX-1838: the build a restart would open (the staged one, or files already replaced under this app) and where its files are. */
export function nextNightly(i: NightlyInfo, o: { home: string; bundle: string; appPath: string }): { sha: string; appPath: string } | null {
  if (i.staged) return { sha: i.staged.sha, appPath: join(channelDir(o.home), NIGHTLY_CHANNEL.stagedDir, basename(o.bundle), o.appPath.slice(o.bundle.length)) };
  return i.swapped ? { sha: i.swapped.sha, appPath: o.appPath } : null;
}

/** IDX-1838: the update script said, moments ago, that it is about to put this build in place. */
export function isApplying(home: string, sha?: string, now: number = Date.now()): boolean {
  const m = readJson<{ sha?: string; at?: number }>(join(channelDir(home), NIGHTLY_CHANNEL.applyingFile));
  return m !== null && m !== undefined && (sha === undefined || m.sha === sha) && typeof m.at === 'number' && Math.abs(now - m.at) <= ENGINE_STAYS.applyMarkerMs;
}

/**
 * IDX-1603: what the update script reads as "running". The power-blocker snapshot counts only chats that are Working and tracked jobs; the quit
 * guard's answer (`activeChatLabels`) also names chats waiting on the person and idle chats with helpers or background jobs still running. An
 * update cuts all of those, so the larger count wins. `labels` is null when the host could not say (a failed or timed-out check): that reads as
 * one busy chat, never as nothing, so an unattended update waits.
 */
export function busyCounts(snapshot: { chats: number; jobs: number }, labels: readonly string[] | null): { chats: number; jobs: number } {
  const cut = labels === null ? 1 : labels.length;
  return { chats: Math.max(snapshot.chats, cut), jobs: snapshot.jobs };
}

/** Written every `activityEveryMs`; the update script installs by itself only when this says nobody is using Nightly. */
export function writeActivity(home: string, a: Activity): void {
  try {
    const dir = channelDir(home);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, NIGHTLY_CHANNEL.activityFile);
    writeFileSync(`${file}.tmp`, JSON.stringify(a));
    renameSync(`${file}.tmp`, file);
  } catch { /* a convenience: the script then treats Nightly as in use */ }
}

const ARGS: Record<Exclude<NightlyAction, 'reseed'>, string[]> = { update: ['--now'], apply: ['--apply'], rollback: ['--rollback'] };

/**
 * Start the update script, detached so it outlives this app (it quits and reopens Nightly). Runs under this Electron as Node.
 * Returns false when the build has no script to run (not built by the script, or the worktree is gone).
 */
export function startNightlyScript(o: { info: NightlyBuildInfo | null; action: Exclude<NightlyAction, 'reseed'>; execPath: string; home: string }): boolean {
  const repo = o.info?.repo;
  if (!repo) return false;
  const script = join(repo, 'scripts/nightly/update.mjs');
  if (!existsSync(script)) return false;
  const dir = channelDir(o.home);
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'last-run.log');
  writeFileSync(out, '');
  const child = spawn(o.execPath, [script, ...ARGS[o.action], '--from-app'], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', IDX_NIGHTLY_RUN_LOG: out },
    cwd: repo,
  });
  child.unref();
  return true;
}
