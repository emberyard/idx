/**
 * IDX-1259: makes the clickable "IDX Dev" launcher (default ~/Applications/IDX Dev.app) with the DEV icon. See
 * devLauncherPlan in dev-app-plan.ts for why (the old hand-made AppleScript launcher showed a script icon).
 *
 *   node scripts/dev-launcher.ts [--out <path/IDX Dev.app>] [--run <start script>]
 *
 * An existing launcher at --out is moved aside to "<out>.replaced-<time>", never deleted. macOS only.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_LAUNCHER, devLauncherPlan, launcherExecutable, launcherInfoPlist, plistXml } from './dev-app-plan.ts';

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const desktopDir = dirname(dirname(fileURLToPath(import.meta.url)));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Same actool call electron-builder makes for `mac.icon: *.icon`, so the launcher looks like the packaged IDX Dev. */
function compileIcon(iconBundle: string): { car: string; icns: string } | null {
  const work = mkdtempSync(join(tmpdir(), 'idx-dev-launcher-'));
  const out = join(work, 'out');
  mkdirSync(out);
  const icon = join(work, `${DEV_LAUNCHER.iconName}.icon`);
  cpSync(iconBundle, icon, { recursive: true });
  try {
    execFileSync('xcrun', ['actool', icon, '--compile', out, '--output-format', 'human-readable-text', '--output-partial-info-plist', join(out, 'partial.plist'),
      '--app-icon', DEV_LAUNCHER.iconName, '--include-all-app-icons', '--enable-on-demand-resources', 'NO', '--development-region', 'en',
      '--target-device', 'mac', '--minimum-deployment-target', '26.0', '--platform', 'macosx'], { stdio: 'ignore' });
  } catch { return null; }
  const car = join(out, 'Assets.car');
  const icns = join(out, `${DEV_LAUNCHER.iconName}.icns`);
  return existsSync(car) && existsSync(icns) ? { car, icns } : null;
}

if (process.platform !== 'darwin') {
  console.error('[dev-launcher] macOS only');
  process.exit(1);
}
const plan = devLauncherPlan(desktopDir, homedir(), { out: arg('--out'), runScript: arg('--run') });
if (!existsSync(plan.runScript)) console.warn(`[dev-launcher] note: ${plan.runScript} does not exist yet; the launcher will run it once it does`);

const staging = `${plan.appPath}.making`;
if (existsSync(staging)) renameSync(staging, `${staging}-${Date.now()}`);
const contents = join(staging, 'Contents');
mkdirSync(join(contents, 'MacOS'), { recursive: true });
mkdirSync(join(contents, 'Resources'), { recursive: true });

const compiled = compileIcon(plan.iconBundle);
if (compiled) {
  cpSync(compiled.car, join(contents, 'Resources', 'Assets.car'));
  cpSync(compiled.icns, join(contents, 'Resources', DEV_LAUNCHER.icnsFile));
} else {
  console.warn('[dev-launcher] actool not available (Xcode missing?): using the committed DEV .icns only');
  cpSync(plan.iconFallback, join(contents, 'Resources', DEV_LAUNCHER.icnsFile));
}
writeFileSync(join(contents, 'Info.plist'), plistXml(launcherInfoPlist(plan, compiled !== null)));
writeFileSync(join(contents, 'PkgInfo'), 'APPL????');
const exe = join(contents, 'MacOS', DEV_LAUNCHER.executable);
writeFileSync(exe, launcherExecutable(plan));
chmodSync(exe, 0o755);
execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', staging], { stdio: 'ignore' });

if (existsSync(plan.appPath)) {
  // Not ending in .app: Spotlight and Launchpad stop listing the old one, and nothing is deleted.
  const aside = `${plan.appPath}.replaced-${Date.now()}`;
  renameSync(plan.appPath, aside);
  console.log(`[dev-launcher] moved the old launcher to ${aside}`);
}
renameSync(staging, plan.appPath);
// A fresh registration and modification date make Finder, Spotlight and the Dock read the new icon.
execFileSync('/usr/bin/touch', [plan.appPath]);
try { execFileSync(LSREGISTER, ['-f', plan.appPath], { stdio: 'ignore' }); } catch { /* the icon still shows after the next Finder refresh */ }
console.log(`[dev-launcher] made ${plan.appPath} (${compiled ? 'Assets.car + icon.icns' : 'icon.icns only'}), runs ${plan.runScript}`);
