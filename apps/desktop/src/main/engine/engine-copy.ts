import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { ENGINE_STAYS } from '@idx/protocol/config-engine';
import type { Log } from '../log';

/**
 * IDX-1838: the engine runs from its own copy of the app, one folder per build (`<data>/engine/<name>-<hash>`). Node loads files when they are first
 * needed, so an engine started from the installed app would pick up the NEW build's files once the app is replaced (measured: it did). A copy
 * is an APFS clone (`cp -c`): under two seconds and almost no disk space. The folder name has no `.app`, so macOS never lists it as an app.
 */
export interface EngineHome { execPath: string; appPath: string; resourcesPath: string; root: string; bundle: string }

const run = (file: string, args: string[], timeout: number): Promise<string> => new Promise((resolve, reject) => {
  execFile(file, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => { if (err) reject(err); else resolve(stdout); });
});

/** `<x>.app` of a packaged app's binary (`<x>.app/Contents/MacOS/<name>`). */
export const bundleOf = (execPath: string): string => dirname(dirname(dirname(execPath)));

/** The build's own identity: the hash of its signature's resource list, which covers every file. null = not signed, so no copy can be checked. */
export function buildId(bundle: string): string | null {
  try { return createHash('sha256').update(readFileSync(join(bundle, 'Contents/_CodeSignature/CodeResources'))).digest('hex').slice(0, ENGINE_STAYS.idChars); } catch { return null; }
}

/** Makes (or finds) the copy of the installed app. null = no usable copy; the caller then starts the engine from the app itself and never leaves it running. */
export async function prepareEngineCopy(o: { execPath: string; appPath: string; resourcesPath: string; dataDir: string; log: Log }): Promise<EngineHome | null> {
  const bundle = bundleOf(o.execPath);
  const id = buildId(bundle);
  if (process.platform !== 'darwin' || id === null || !o.appPath.startsWith(bundle + sep)) return null;
  const dir = join(o.dataDir, ENGINE_STAYS.copiesDir);
  const root = join(dir, `${basename(bundle).replace(/\.app$/, '').replace(/\s+/g, '-')}-${id}`);
  const moved = (p: string): string => root + p.slice(bundle.length);
  const home: EngineHome = { execPath: moved(o.execPath), appPath: moved(o.appPath), resourcesPath: moved(o.resourcesPath), root, bundle };
  if (existsSync(home.execPath)) return home;
  const tmp = `${root}.tmp-${process.pid}`;
  const t0 = Date.now();
  try {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      await run('/usr/bin/tmutil', ['addexclusion', dir], 5_000).catch(() => ''); // it is made again from the app: no need to back it up
    }
    rmSync(tmp, { recursive: true, force: true });
    await run('/bin/cp', ['-cR', bundle, tmp], ENGINE_STAYS.copyTimeoutMs);
    // The app may have been replaced while it was copied: the copy must be exactly one build.
    await run('/usr/bin/codesign', ['--verify', tmp], ENGINE_STAYS.verifyTimeoutMs);
    if (buildId(tmp) !== id) throw new Error('the app changed while it was copied');
    renameSync(tmp, root);
    o.log('info', `engine copy made in ${Date.now() - t0}ms: ${basename(root)}`);
    return home;
  } catch (err) {
    o.log('warn', `engine copy failed; the engine runs from the app and stops with it: ${err instanceof Error ? err.message : String(err)}`);
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* the next start tries again */ }
    return null;
  }
}

/** Removes copies no running process uses (an engine, or a tool server or job it started). When `ps` cannot say, nothing is removed. */
export async function pruneEngineCopies(o: { dataDir: string; keep: string | null; log: Log }): Promise<void> {
  const dir = join(o.dataDir, ENGINE_STAYS.copiesDir);
  if (!existsSync(dir)) return;
  let commands: string;
  try { commands = await run('/bin/ps', ['-axww', '-o', 'command='], 10_000); } catch { return; }
  if (commands.trim() === '') return;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (path === o.keep || commands.includes(path)) continue;
    try { rmSync(path, { recursive: true, force: true }); o.log('info', `engine copy no longer used, removed: ${name}`); } catch { /* next time */ }
  }
}
