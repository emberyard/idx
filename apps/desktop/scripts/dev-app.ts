/**
 * IDX-52: `pnpm dev` runs IDX as "IDX Dev", never as "Electron". Makes (once; idempotent) a private copy of
 * node_modules' Electron.app renamed to "IDX Dev" with the DEV icon and its own bundle id, re-signs it ad hoc,
 * registers it with LaunchServices, then (with `--run <cmd…>`) starts the command with ELECTRON_EXEC_PATH pointing at
 * it. Writes only under apps/desktop/node_modules. Anything failing falls back to plain Electron with a warning: it
 * never blocks `pnpm dev`. Not macOS: runs the command unchanged.
 *
 *   node scripts/dev-app.ts                 prepare only (prints the executable path)
 *   node scripts/dev-app.ts --run <cmd…>    prepare, then run <cmd…> with ELECTRON_EXEC_PATH set
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devAppPlan, helperPlistEdits, mainPlistEdits, stampFor, type DevAppPlan, type DevAppStamp } from './dev-app-plan.ts';

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const desktopDir = dirname(dirname(fileURLToPath(import.meta.url)));

function plistGet(plist: string, key: string): string {
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim();
}
function plistSet(plist: string, edits: Record<string, string>): void {
  for (const [k, v] of Object.entries(edits)) {
    try { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${k} ${v}`, plist], { stdio: 'ignore' }); } catch {
      execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${k} string ${v}`, plist], { stdio: 'ignore' });
    }
  }
}

function prepare(): DevAppPlan {
  const plan = devAppPlan(desktopDir);
  const require = createRequire(join(desktopDir, 'package.json'));
  const electronExec = require('electron') as unknown as string; // path to node_modules' Electron (downloads it if missing)
  const electronVersion = (JSON.parse(readFileSync(require.resolve('electron/package.json'), 'utf8')) as { version: string }).version;
  const srcApp = electronExec.slice(0, electronExec.indexOf('.app/') + '.app'.length);
  const iconSha256 = createHash('sha256').update(readFileSync(plan.iconSource)).digest('hex');
  const want = stampFor(plan, electronVersion, iconSha256);
  const have = existsSync(plan.stampPath) ? (JSON.parse(readFileSync(plan.stampPath, 'utf8')) as DevAppStamp) : null;
  if (have && JSON.stringify(have) === JSON.stringify(want) && existsSync(plan.execPath)) return plan;

  console.log(`[dev-app] making ${plan.appPath} from Electron ${electronVersion}`);
  rmSync(plan.appPath, { recursive: true, force: true });
  rmSync(plan.stampPath, { force: true });
  mkdirSync(dirname(plan.appPath), { recursive: true });
  execFileSync('/usr/bin/ditto', [srcApp, plan.appPath]); // a real copy: node_modules' Electron.app is never touched
  const contents = join(plan.appPath, 'Contents');
  copyFileSync(plan.iconSource, join(contents, 'Resources', plan.iconFile));
  plistSet(join(contents, 'Info.plist'), mainPlistEdits(plan));
  const frameworks = join(contents, 'Frameworks');
  for (const entry of readdirSync(frameworks)) {
    if (!entry.endsWith('.app')) continue;
    const plist = join(frameworks, entry, 'Contents', 'Info.plist');
    plistSet(plist, helperPlistEdits(plan, { name: plistGet(plist, 'CFBundleName'), bundleId: plistGet(plist, 'CFBundleIdentifier') }));
  }
  // The edited plists break Electron's ad-hoc seal; re-sign the copy (ad hoc, local only).
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', plan.appPath], { stdio: 'ignore' });
  try { execFileSync(LSREGISTER, ['-f', plan.appPath], { stdio: 'ignore' }); } catch { /* name/icon still apply on launch */ }
  writeFileSync(plan.stampPath, `${JSON.stringify(want, null, 2)}\n`);
  return plan;
}

/**
 * IDX-546: live suites now run side by side, and each launch calls this script. Only one process may (re)make the copy at a time:
 * the others wait here, then find the stamp current and return at once. A lock whose owner died is taken over.
 */
function prepareLocked(): DevAppPlan {
  const lock = `${devAppPlan(desktopDir).appPath}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  const end = Date.now() + 300_000;
  for (;;) {
    try { mkdirSync(lock); writeFileSync(join(lock, 'owner'), String(process.pid)); break; } catch {
      let owner = 0;
      try { owner = Number(readFileSync(join(lock, 'owner'), 'utf8')); } catch { /* being written */ }
      let alive = true;
      if (owner > 0) { try { process.kill(owner, 0); } catch (e) { alive = (e as NodeJS.ErrnoException).code === 'EPERM'; } }
      if (!alive) { rmSync(lock, { recursive: true, force: true }); continue; }
      if (Date.now() > end) throw new Error('timed out waiting for another process to make the IDX Dev app');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
  try { return prepare(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

const runAt = process.argv.indexOf('--run');
const cmd = runAt >= 0 ? process.argv.slice(runAt + 1) : [];
let execPath: string | undefined;
if (process.platform === 'darwin') {
  try {
    execPath = prepareLocked().execPath;
    if (cmd.length === 0) console.log(execPath);
  } catch (err) {
    console.warn(`[dev-app] could not make the IDX Dev app (${String(err)}); running plain Electron`);
  }
}
if (cmd.length > 0) {
  const [bin, ...args] = cmd as [string, ...string[]];
  const child = spawn(bin, args, { stdio: 'inherit', env: execPath ? { ...process.env, ELECTRON_EXEC_PATH: execPath } : process.env });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { child.kill(sig); });
  child.on('exit', (code, signal) => { process.exit(code ?? (signal ? 1 : 0)); });
}
