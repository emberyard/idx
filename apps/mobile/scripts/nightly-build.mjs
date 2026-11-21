#!/usr/bin/env node
// IDX-1113: build the IDX Nightly iPhone app (the binary). Needed only once, and again when native code changes (a new
// runtime version); JavaScript-only changes reach the phone over the air from the Nightly desktop (nightly-bundle.mjs).
//
//   node apps/mobile/scripts/nightly-build.mjs [--sim] [--device] [--install] [--out <dir>]
//     --sim      simulator build (default when nothing else is asked)
//     --device   iPhone build signed with the "IDX Nightly Dev" development profile already on this Mac (no Apple sign-in,
//                no -allowProvisioningUpdates: if the profile or the signing identity is missing it stops and says so)
//     --install  after --device: install on the paired iPhone, only if it is connected and Developer Mode is on
// Heavy (Xcode): run it through the night slot gate; it caps Xcode at -jobs 8 and waits while another xcodebuild runs. ios/ is regenerated for Nightly (expo prebuild --clean) and is
// gitignored; a later stable shots build regenerates it again. Prints the .app paths and the runtime version as JSON last.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '../..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const device = args.includes('--device');
const sim = args.includes('--sim') || !device;
const install = args.includes('--install');
const out = resolve(opt('--out') ?? join(tmpdir(), 'idx-nightly-phone-build'));
const TEAM = '83QS27FD9B';
const PROFILE = 'IDX Nightly Dev';
const BUNDLE = 'dev.emberyard.idx.phone.nightly';
const SCHEME = 'IDXNightly';
/** Shared Mac: cap Xcode's parallel compile jobs (IDX_XCODE_JOBS to change). */
const JOBS = Number(process.env.IDX_XCODE_JOBS ?? 8);
const t0 = Date.now();
const log = (m) => console.log(`[nightly-build ${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
const fail = (m) => { console.error(`[nightly-build] ${m}`); process.exit(1); };

// Keys and the update address (made once; kept).
execFileSync(process.execPath, [join(app, 'scripts/nightly-keys.mjs')], { stdio: 'inherit', env: process.env });

const env = { ...process.env, CI: '1', LANG: 'en_US.UTF-8', IDX_PHONE_VARIANT: 'nightly' };
for (const k of ['GEM_PATH', 'GEM_HOME', 'RUBYOPT', 'RUBYLIB', 'IDX_NIGHTLY_RUNTIME', 'IDX_NIGHTLY_TEAM', 'IDX_NIGHTLY_PROFILE', 'ANTHROPIC_API_KEY']) delete env[k];
const runtime = JSON.parse(execFileSync(process.execPath, [join(app, 'node_modules/expo-updates/bin/cli.js'), 'runtimeversion:resolve', '--platform', 'ios'], { cwd: app, env, encoding: 'utf8' })).runtimeVersion;
if (!runtime) fail('no runtime version');
const sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
Object.assign(env, { IDX_NIGHTLY_RUNTIME: runtime, EXPO_PUBLIC_IDX_VARIANT: 'nightly', EXPO_PUBLIC_IDX_SHA: sha, EXPO_PUBLIC_IDX_BUILT_AT: new Date().toISOString() });
log(`runtime ${runtime.slice(0, 12)} sha ${sha.slice(0, 9)}`);

if (device) {
  const ids = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  if (!/Apple Development/.test(ids)) fail('no "Apple Development" signing identity on this Mac. One-time: see the Nightly notes.');
  const profiles = join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles');
  const found = existsSync(profiles) && readdirSync(profiles).some((f) => {
    try { return execFileSync('security', ['cms', '-D', '-i', join(profiles, f)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).includes(`<string>${PROFILE}</string>`); } catch { return false; }
  });
  if (!found) fail(`the "${PROFILE}" profile is not on this Mac. One-time: see the Nightly notes.`);
  Object.assign(env, { IDX_NIGHTLY_TEAM: TEAM, IDX_NIGHTLY_PROFILE: PROFILE });
}

// ios/ for Nightly: regenerate when it is missing or was made for the stable app or with other signing.
const marker = join(app, 'ios', '.idx-variant');
const want = `nightly ${runtime} ${device ? 'signed' : 'unsigned'}`;
if (!existsSync(join(app, 'ios', `${SCHEME}.xcworkspace`)) || !existsSync(marker) || readFileSync(marker, 'utf8') !== want) {
  log('expo prebuild --clean (ios/ is generated and gitignored)');
  execFileSync('npx', ['expo', 'prebuild', '--platform', 'ios', '--no-install', '--clean'], { cwd: app, env, stdio: 'inherit' });
  const brew = spawnSync('brew', ['--prefix'], { encoding: 'utf8' });
  const pod = process.env.IDX_POD ?? (brew.status === 0 && existsSync(join(brew.stdout.trim(), 'bin/pod')) ? join(brew.stdout.trim(), 'bin/pod') : 'pod');
  if (brew.status === 0) env.PATH = `${join(brew.stdout.trim(), 'bin')}:${env.PATH}`;
  log(`pod install (${pod})`);
  execFileSync(pod, ['install'], { cwd: join(app, 'ios'), env, stdio: 'inherit' });
  writeFileSync(marker, want);
}

/** One Xcode build at a time on this Mac: wait (capped) while another xcodebuild runs. */
const waitForOtherXcode = () => {
  const until = Date.now() + 30 * 60_000;
  for (;;) {
    // A compile (build/archive), not Maestro's long-running `xcodebuild test-without-building` driver.
    const procs = spawnSync('pgrep', ['-fl', 'xcodebuild'], { encoding: 'utf8' }).stdout ?? '';
    const busy = procs.split('\n').some((l) => /\/xcodebuild\s/.test(l) && !/test-without-building/.test(l));
    if (!busy) return;
    if (Date.now() > until) fail('another xcodebuild has been running for 30 min; try again later');
    log('another xcodebuild is running; waiting');
    spawnSync('sleep', ['20']);
  }
};

const xcode = (sdk, extra) => {
  const derived = join(out, `derived-${sdk}`);
  waitForOtherXcode();
  log(`xcodebuild ${SCHEME} Release ${sdk} (-jobs ${JOBS})`);
  const r = spawnSync('xcodebuild', ['-workspace', join(app, 'ios', `${SCHEME}.xcworkspace`), '-scheme', SCHEME, '-configuration', 'Release', '-sdk', sdk,
    '-destination', sdk === 'iphoneos' ? 'generic/platform=iOS' : 'generic/platform=iOS Simulator', '-derivedDataPath', derived, '-jobs', String(JOBS), 'COMPILER_INDEX_STORE_ENABLE=NO', ...extra, 'build'],
  { env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  writeFileSync(join(out, `xcodebuild-${sdk}.log`), `${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  if (r.status !== 0) {
    const lines = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.split('\n').filter((l) => /error:|requires a provisioning|Signing|Development Team|No profiles/i.test(l)).slice(0, 30);
    console.error(lines.join('\n'));
    fail(`xcodebuild ${sdk} failed (full log ${join(out, `xcodebuild-${sdk}.log`)}). If it asks for an Apple account, do not retry with credentials.`);
  }
  const built = join(derived, 'Build/Products', `Release-${sdk}`, `${SCHEME}.app`);
  if (!existsSync(built)) fail(`built but ${built} is missing`);
  const dest = join(out, sdk === 'iphoneos' ? 'IDX Nightly (iPhone).app' : 'IDX Nightly (Simulator).app');
  rmSync(dest, { recursive: true, force: true });
  cpSync(built, dest, { recursive: true });
  return dest;
};

mkdirSync(out, { recursive: true });
const result = { runtimeVersion: runtime, sha, bundleId: BUNDLE };
if (sim) result.simulatorApp = xcode('iphonesimulator', ['CODE_SIGN_IDENTITY=-', 'CODE_SIGNING_REQUIRED=NO', 'CODE_SIGNING_ALLOWED=YES', 'DEVELOPMENT_TEAM=']);
if (device) {
  result.deviceApp = xcode('iphoneos', []);
  if (install) {
    const list = JSON.parse((() => { const f = join(out, 'devices.json'); execFileSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', f], { stdio: 'ignore' }); return readFileSync(f, 'utf8'); })());
    const phones = (list.result?.devices ?? []).filter((d) => d.hardwareProperties?.deviceType === 'iPhone' && d.connectionProperties?.pairingState === 'paired');
    const ready = phones.find((d) => d.connectionProperties?.tunnelState === 'connected' && d.deviceProperties?.developerModeStatus === 'enabled');
    if (!ready) {
      result.installed = false;
      result.why = phones.length === 0 ? 'no paired iPhone' : phones.map((d) => `${d.hardwareProperties?.marketingName ?? d.hardwareProperties?.productType}: ${d.connectionProperties?.tunnelState === 'connected' ? '' : 'not connected, '}Developer Mode ${d.deviceProperties?.developerModeStatus ?? 'unknown'}`).join('; ');
      log(`not installed: ${result.why}`);
    } else {
      log(`installing on ${ready.hardwareProperties?.marketingName}`);
      execFileSync('xcrun', ['devicectl', 'device', 'install', 'app', '--device', ready.identifier, result.deviceApp], { stdio: 'inherit' });
      result.installed = true;
    }
  }
}
result.seconds = Math.round((Date.now() - t0) / 1000);
console.log(JSON.stringify(result));
