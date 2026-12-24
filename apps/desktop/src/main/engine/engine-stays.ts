import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINE_STAYS } from '@idx/protocol/config-engine';
import type { HostLock } from '../host/lockfile';
import type { HostCommand } from '../paths';
import type { Log } from '../log';
import { prepareEngineCopy, pruneEngineCopies, type EngineHome } from './engine-copy';
import { appWireFile, engineWireFile, wireRefusal } from './wire';

export interface EngineStaysDeps {
  dataDir: string;
  /** This app, as installed. */
  execPath: string;
  appPath: string;
  resourcesPath: string;
  packaged: boolean;
  /** The engine command for an app at these paths (`resolveHostCommand` with this run's env and stdin). */
  command(at: { execPath: string; appPath: string; resourcesPath: string }): HostCommand;
  /** The engine's main file for an app at this path (no side effects, unlike `command`, which issues a fresh token). */
  entry(appPath: string): string;
  readLock(): Promise<HostLock | null>;
  log: Log;
}

/**
 * IDX-1838: everything the app decides about leaving its engine running. The switch lives in the engine's database, so the app keeps the last value it
 * saw in a small file for the next start. Off (or a missing file) = `command()` is exactly the command of before and nothing is ever left running.
 */
export function createEngineStays(d: EngineStaysDeps) {
  const file = join(d.dataDir, ENGINE_STAYS.switchFile);
  let on = false;
  try { on = readFileSync(file, 'utf8').trim() === '1'; } catch { /* never switched on */ }
  let home: EngineHome | null = null;
  const installed = { execPath: d.execPath, appPath: d.appPath, resourcesPath: d.resourcesPath };
  /** What this app would start (a copy once one is made). */
  const at = (): typeof installed => home ?? installed;
  const canStay = (): boolean => on && (home !== null || !d.packaged);

  // The question is asked every half minute while an update waits; the files are large and change only with a build.
  let last: { key: string; answer: string | null } | null = null;
  const fits = (appPath: string, entry: string): string | null => {
    const [client, engine] = [appWireFile(appPath), engineWireFile(entry)];
    const stamp = (f: string): string => { try { const s = statSync(f); return `${f}:${s.ino}:${s.mtimeMs}:${s.size}`; } catch { return `${f}:none`; } };
    const key = `${stamp(client)}|${stamp(engine)}`;
    if (last?.key !== key) last = { key, answer: wireRefusal(client, engine) };
    return last.answer;
  };

  const setSwitch = (next: boolean): void => {
    if (next === on) return;
    on = next;
    try { writeFileSync(`${file}.tmp`, next ? '1' : '0', { mode: 0o600 }); renameSync(`${file}.tmp`, file); } catch (err) { d.log('warn', `engine switch not kept: ${String(err)}`); }
    d.log('info', next ? 'the engine may stay running through a relaunch, from its next start' : 'the engine stops with the app');
  };

  return {
    get on(): boolean { return on; },
    setSwitch,
    /** Before the engine starts: the copy it runs from. Undefined = nothing to wait for (Off, or an unpackaged run, which has no bundle to replace). */
    prepare(): Promise<void> | undefined {
      if (!on || !d.packaged) return undefined;
      return prepareEngineCopy({ ...installed, dataDir: d.dataDir, log: d.log }).then((h) => { home = h; });
    },
    command(): HostCommand {
      if (!canStay()) return d.command(installed);
      const cmd = d.command(at());
      return { ...cmd, detached: true, env: { ...cmd.env, [ENGINE_STAYS.env.stays]: '1', ...(home ? { [ENGINE_STAYS.env.copy]: home.root, [ENGINE_STAYS.env.bundle]: home.bundle } : {}) } };
    },
    /** Why this app cannot use the engine that is already running (null = it can). Only an engine that was left running on purpose is judged. */
    refusal(lock: HostLock): string | null {
      if (lock.stays !== true || lock.entry === undefined) return null;
      return fits(d.appPath, lock.entry);
    },
    /** May the running engine be left for the app at `nextApp` (default: this same app)? null = yes, else why not. */
    async leaveRefusal(nextApp: string = d.appPath): Promise<string | null> {
      if (!on) return 'the switch is off';
      const lock = await d.readLock().catch(() => null);
      if (lock?.stays !== true || lock.entry === undefined) return 'the running engine was not started to stay';
      return fits(nextApp, lock.entry);
    },
    /** The running engine is another build's than the one this app would start. */
    async isOlderBuild(): Promise<boolean> {
      const lock = await d.readLock().catch(() => null);
      if (lock?.stays !== true || lock.entry === undefined) return false;
      if (on && d.packaged && home === null) home = await prepareEngineCopy({ ...installed, dataDir: d.dataDir, log: d.log });
      return d.entry(at().appPath) !== lock.entry;
    },
    prune: async (): Promise<void> => { if (d.packaged) await pruneEngineCopies({ dataDir: d.dataDir, keep: home?.root ?? null, log: d.log }); },
  };
}
export type EngineStays = ReturnType<typeof createEngineStays>;
