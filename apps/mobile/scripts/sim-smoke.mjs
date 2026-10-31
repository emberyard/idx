#!/usr/bin/env node
// IDX-674 P1: iOS Simulator smoke test for the native app. Headless: `xcrun simctl` only (Simulator.app is never opened, nothing
// shows on the screen), a throwaway simulator made for this run and deleted after it, a Release build signed ad-hoc only ("Sign to Run Locally",
// the JS bundle inside, no Metro), no Apple account, no certificate. Checks: the app installs, launches, stays running, and (when Maestro is
// already installed) the pairing screen's testIDs are on screen. Saves a screenshot.
//
//   node apps/mobile/scripts/sim-smoke.mjs [outDir] [--skip-build] [--maestro]
//
// Every wait is capped and prints a line.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outDir = resolve(args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), `idx-mobile-smoke-${Date.now()}`));
const skipBuild = args.includes('--skip-build');
const useMaestro = args.includes('--maestro');
mkdirSync(outDir, { recursive: true });
const derived = join(outDir, 'derived');
const config = JSON.parse(readFileSync(join(app, 'app.json'), 'utf8')).expo;
const bundleId = config.ios.bundleIdentifier;
const LAUNCH_SETTLE_MS = 8000;
const BUILD_CAP_MS = 40 * 60_000;

const log = (m) => console.log(`[sim-smoke ${new Date().toISOString().slice(11, 19)}] ${m}`);
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

function build() {
  if (!existsSync(join(app, 'ios'))) {
    log('expo prebuild --platform ios');
    run('npx', ['expo', 'prebuild', '--platform', 'ios', '--no-install'], { cwd: app, env: { ...process.env, CI: '1' } });
  }
  if (!existsSync(join(app, 'ios', 'Pods'))) {
    log('pod install');
    // React Native 0.88 pods need CocoaPods 1.15+ (visionOS targets); IDX_POD points at a newer one when the system's is older.
    run(process.env.IDX_POD ?? 'pod', ['install'], { cwd: join(app, 'ios'), timeout: BUILD_CAP_MS, env: { ...process.env, LANG: 'en_US.UTF-8' } });
  }
  const scheme = config.name;
  log(`xcodebuild ${scheme} Release for the simulator, ad-hoc local signing (log: ${join(outDir, 'xcodebuild.log')})`);
  const r = spawnSync('xcodebuild', [
    '-workspace', join(app, 'ios', `${scheme}.xcworkspace`), '-scheme', scheme, '-configuration', 'Release', '-sdk', 'iphonesimulator',
    '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', derived,
    // Ad-hoc "Sign to Run Locally" (identity '-'): no Apple account, no certificate, simulator only. Unsigned (CODE_SIGNING_ALLOWED=NO)
    // drops the entitlements, and then the Keychain refuses the device token (errSecMissingEntitlement).
    'CODE_SIGN_IDENTITY=-', 'CODE_SIGNING_REQUIRED=NO', 'DEVELOPMENT_TEAM=', 'COMPILER_INDEX_STORE_ENABLE=NO', 'build',
  ], { encoding: 'utf8', maxBuffer: 1 << 30, timeout: BUILD_CAP_MS });
  writeFileSync(join(outDir, 'xcodebuild.log'), `${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  check('xcodebuild', r.status === 0, r.status === 0 ? '' : (r.stdout ?? '').split('\n').filter((l) => /error:/.test(l)).slice(0, 5).join(' | ') || `exit ${r.status}`);
  if (r.status !== 0) finish();
}

function appPath() {
  return join(derived, 'Build', 'Products', 'Release-iphonesimulator', `${config.name}.app`);
}

/** The newest iOS runtime and an iPhone device type it supports. */
function pickTarget() {
  const rt = JSON.parse(run('xcrun', ['simctl', 'list', 'runtimes', '-j'])).runtimes
    .filter((r) => r.isAvailable && r.platform === 'iOS').sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true })).at(-1);
  if (!rt) throw new Error('no iOS simulator runtime installed (Xcode > Settings > Components)');
  const type = rt.supportedDeviceTypes.filter((d) => d.productFamily === 'iPhone').at(-1);
  return { runtime: rt.identifier, runtimeName: rt.name, deviceType: type.identifier, deviceName: type.name };
}

let udid = null;
function finish() {
  if (udid) {
    try { run('xcrun', ['simctl', 'shutdown', udid]); } catch { /* already off */ }
    try { run('xcrun', ['simctl', 'delete', udid]); log(`deleted simulator ${udid}`); } catch (e) { log(`could not delete simulator ${udid}: ${e.message} -- run: xcrun simctl delete ${udid}`); }
  }
  writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log('\n| check | result | detail |\n|---|---|---|');
  for (const r of results) console.log(`| ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.detail} |`);
  console.log(`\nout: ${outDir}`);
  process.exit(failed.length === 0 && results.length > 0 ? 0 : 1);
}
process.on('SIGINT', finish);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!skipBuild) build();
  const bundle = appPath();
  check('app built', existsSync(bundle), bundle);
  if (!existsSync(bundle)) return finish();

  const t = pickTarget();
  udid = run('xcrun', ['simctl', 'create', 'IDX smoke (IDX-674)', t.deviceType, t.runtime]).trim();
  log(`made simulator ${udid} (${t.deviceName}, ${t.runtimeName}); booting headless`);
  run('xcrun', ['simctl', 'boot', udid]);
  const bootStart = Date.now();
  // `bootstatus -b` waits for the boot to finish; capped by the timeout.
  run('xcrun', ['simctl', 'bootstatus', udid, '-b'], { timeout: 5 * 60_000 });
  check('simulator booted', true, `${Math.round((Date.now() - bootStart) / 1000)} s`);

  run('xcrun', ['simctl', 'install', udid, bundle]);
  check('installed', true);
  const pid = run('xcrun', ['simctl', 'launch', udid, bundleId]).trim();
  check('launched', /:\s*\d+$/.test(pid), pid);
  for (let waited = 0; waited < LAUNCH_SETTLE_MS; waited += 2000) { log(`settling ${waited / 1000} s`); await sleep(2000); }
  const listed = run('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list']);
  check('still running after launch', listed.includes(bundleId));
  const shot = join(outDir, 'pair-screen.png');
  run('xcrun', ['simctl', 'io', udid, 'screenshot', shot]);
  check('screenshot', existsSync(shot), shot);

  const maestro = join(homedir(), '.maestro', 'bin', 'maestro');
  if (useMaestro && existsSync(maestro)) {
    const flow = join(outDir, 'pair-screen.yaml');
    writeFileSync(flow, [`appId: ${bundleId}`, '---', '- assertVisible:', '    id: "screen-pair"', '- assertVisible:', '    id: "pair-scan"', '- tapOn:', '    id: "pair-type"', '- assertVisible:', '    id: "pair-address"', '- assertVisible:', '    id: "pair-code"', ''].join('\n'));
    const m = spawnSync(maestro, ['--device', udid, 'test', flow], { encoding: 'utf8', timeout: 5 * 60_000 });
    writeFileSync(join(outDir, 'maestro.log'), `${m.stdout ?? ''}\n${m.stderr ?? ''}`);
    check('maestro: pairing screen testIDs', m.status === 0, m.status === 0 ? '' : `exit ${m.status}, see maestro.log`);
    run('xcrun', ['simctl', 'io', udid, 'screenshot', join(outDir, 'pair-typed.png')]);
  } else if (useMaestro) {
    check('maestro: not installed (skipped, never installed by this script)', true);
  }
  finish();
}

main().catch((e) => { check('smoke', false, String(e?.message ?? e).split('\n')[0]); finish(); });
