#!/usr/bin/env node
// IDX-1113: build the IDX Nightly iPhone app (the binary). Needed only once, and again when native code changes (a new
// runtime version); JavaScript-only changes reach the phone over the air from the Nightly desktop (nightly-bundle.mjs).
//
//   node apps/mobile/scripts/nightly-build.mjs [--sim] [--device] [--install] [--testflight] [--out <dir>]
//     --sim      simulator build (default when nothing else is asked)
//     --device   iPhone build signed with the "IDX Nightly Dev" development profile already on this Mac (no Apple sign-in,
//                no -allowProvisioningUpdates: if the profile or the signing identity is missing it stops and says so)
//     --install  after --device: install on the paired iPhone, only if it is connected and Developer Mode is on
//     --testflight  (IDX-1358) archive for App Store Connect and upload a PRIVATE build: automatic distribution signing with the
//                App Store Connect API key from the vault (asc-api-key-id, asc-api-issuer-id, asc-api-key-p8), the key written
//                0600 to a temp folder and deleted after. Internal testing only (testFlightInternalTestingOnly): never external
//                TestFlight or the App Store. Build number = local yyMMddHHmm (always increases); marketing version = the
//                release version. Same Release configuration, update address, certificate and runtime version as --device, so the
//                TestFlight app takes the Mac's signed Nightly bundles exactly as the development build does. ARCHIVE_ONLY=1
//                archives and signs without uploading. Needs the "IDX Nightly" app record in App Store Connect (made once).
// Heavy (Xcode): run it through the night slot gate; it caps Xcode at -jobs 8 and waits while another xcodebuild runs. ios/ is regenerated for Nightly (expo prebuild --clean) and is
// gitignored; a later stable shots build regenerates it again. Prints the .app paths and the runtime version as JSON last.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '../..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const device = args.includes('--device');
const testflight = args.includes('--testflight');
const sim = args.includes('--sim') || (!device && !testflight);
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
  const found = (existsSync(profiles) ? readdirSync(profiles) : []).flatMap((f) => {
    try { return [execFileSync('security', ['cms', '-D', '-i', join(profiles, f)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })]; } catch { return []; }
  }).filter((p) => p.includes(`<string>${PROFILE}</string>`));
  if (!found.length) fail(`the "${PROFILE}" profile is not on this Mac. One-time: see the Nightly notes.`);
  // IDX-1899: the app asks for push alerts; a profile made before that was switched on fails deep inside Xcode with a longer message.
  if (!found.some((p) => p.includes('<key>aps-environment</key>'))) fail(`the "${PROFILE}" profile has no Push Notifications. In the Apple developer account turn it on for ${BUNDLE}, then renew and download the profile.`);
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
if (testflight) Object.assign(result, archiveAndUpload());
result.seconds = Math.round((Date.now() - t0) / 1000);
console.log(JSON.stringify(result));

/** IDX-1358: what a TestFlight build must carry, read from the generated project before minutes go into an archive. */
function checkDistributionProject() {
  const plist = join(app, 'ios', SCHEME, 'Info.plist');
  const expo = join(app, 'ios', SCHEME, 'Supporting', 'Expo.plist');
  const read = (file, key) => spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, file], { encoding: 'utf8' });
  // Apple refuses the upload (90683) when a purpose string is missing.
  for (const k of ['NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSSpeechRecognitionUsageDescription', 'NSCameraUsageDescription', 'NSLocalNetworkUsageDescription']) {
    if (read(plist, k).status !== 0) fail(`Info.plist lacks ${k}: fix app.json (ios.infoPlist or the plugin options)`);
  }
  // Sealed home Wi-Fi (IDX-1356): the Mac is found by Bonjour, so iOS needs this channel's service type listed (and the
  // local-network purpose string checked above), or the browser finds nothing.
  const bonjour = read(plist, 'NSBonjourServices').stdout;
  if (!bonjour.includes(createRequire(import.meta.url)('../app.config.js').NIGHTLY.bonjourType)) fail('Info.plist NSBonjourServices lacks the Nightly service type (app.config.js NIGHTLY.bonjourType)');
  // Export compliance answered in the binary, as the stable app does, so TestFlight does not ask for each build.
  if (read(plist, 'ITSAppUsesNonExemptEncryption').stdout.trim() !== 'false') fail('Info.plist: ITSAppUsesNonExemptEncryption must be false (app.json ios.infoPlist)');
  // The update address is plain HTTP to <mac>.local: App Transport Security needs the local-networking allowance.
  if (read(plist, 'NSAppTransportSecurity:NSAllowsLocalNetworking').stdout.trim() !== 'true') fail('Info.plist: NSAppTransportSecurity NSAllowsLocalNetworking must be true');
  const want = { EXUpdatesEnabled: 'true', EXUpdatesRuntimeVersion: runtime, EXUpdatesURL: nightlyUrl(), EXUpdatesDisableAntiBrickingMeasures: 'true' };
  for (const [k, v] of Object.entries(want)) {
    const got = read(expo, k).stdout.trim();
    if (got !== v) fail(`Expo.plist ${k} is "${got}", expected "${v}": the TestFlight app would not take the Mac's updates`);
  }
  if (!read(expo, 'EXUpdatesCodeSigningCertificate').stdout.includes('BEGIN CERTIFICATE')) fail('Expo.plist has no update signing certificate: run scripts/nightly-keys.mjs');
  return plist;
}

function nightlyUrl() {
  const cfg = join(process.env.IDX_NIGHTLY_KEYS_DIR || join(homedir(), '.config/idx-nightly/phone-update'), 'config.json');
  return process.env.IDX_NIGHTLY_UPDATE_URL || (existsSync(cfg) ? JSON.parse(readFileSync(cfg, 'utf8')).updateUrl : '');
}

function archiveAndUpload() {
  const plist = checkDistributionProject();
  const vault = (name) => execFileSync('gcloud', ['secrets', 'versions', 'access', 'latest', '--project', (process.env.IDX_VAULT_PROJECT || fail('set IDX_VAULT_PROJECT to your GCP secret-manager project')), '--secret', name],
    { env: { ...process.env, CLOUDSDK_CONFIG: (process.env.IDX_VAULT_GCLOUD_CONFIG || fail('set IDX_VAULT_GCLOUD_CONFIG to your gcloud config folder')) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const keyId = vault('asc-api-key-id');
  const issuer = vault('asc-api-issuer-id');
  const p8 = vault('asc-api-key-p8');
  if (keyId.length === 0 || issuer.length === 0 || !p8.includes('PRIVATE KEY')) fail('App Store Connect API key missing in the vault');
  const keyDir = mkdtempSync(join(tmpdir(), 'idx-asc-'));
  const keyFile = join(keyDir, `AuthKey_${keyId}.p8`);
  writeFileSync(keyFile, `${p8}\n`, { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  const cleanup = () => rmSync(keyDir, { recursive: true, force: true });
  process.on('exit', cleanup);
  try {
    const auth = ['-allowProvisioningUpdates', '-authenticationKeyPath', keyFile, '-authenticationKeyID', keyId, '-authenticationKeyIssuerID', issuer];
    const build = new Date().toLocaleString('sv-SE', { hour12: false }).replace(/\D/g, '').slice(2, 12); // yyMMddHHmm, local time, like testflight.sh
    const version = process.env.IDX_MARKETING_VERSION || execFileSync(process.execPath, [join(root, 'scripts/release/phone-version.mjs'), 'print'], { encoding: 'utf8' }).trim();
    if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`bad marketing version "${version}"`);
    const set = (k, v) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${k} ${v}`, plist]);
    set('CFBundleVersion', build); // the generated Info.plist hardcodes 1
    set('CFBundleShortVersionString', version);
    const archive = join(out, `${SCHEME}.xcarchive`);
    rmSync(archive, { recursive: true, force: true });
    waitForOtherXcode();
    log(`xcodebuild archive ${SCHEME} ${version} (${build}) (-jobs ${JOBS})`);
    const run = (name, a) => {
      const r = spawnSync('xcodebuild', a, { env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
      writeFileSync(join(out, `xcodebuild-${name}.log`), text);
      if (r.status !== 0) {
        console.error(text.split('\n').filter((l) => /error|requires a provisioning|Signing|No profiles|agreement|ITMS-|9\d{4}/i.test(l)).slice(0, 40).join('\n'));
        fail(`xcodebuild ${name} failed (full log ${join(out, `xcodebuild-${name}.log`)})`);
      }
    };
    run('archive', ['-workspace', join(app, 'ios', `${SCHEME}.xcworkspace`), '-scheme', SCHEME, '-configuration', 'Release', '-destination', 'generic/platform=iOS',
      '-archivePath', archive, '-jobs', String(JOBS), 'COMPILER_INDEX_STORE_ENABLE=NO', `DEVELOPMENT_TEAM=${TEAM}`, 'CODE_SIGN_STYLE=Automatic',
      `CURRENT_PROJECT_VERSION=${build}`, `MARKETING_VERSION=${version}`, ...auth, 'archive']);
    const upload = process.env.ARCHIVE_ONLY !== '1';
    const opts = join(out, 'ExportOptions.plist');
    writeFileSync(opts, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>teamID</key><string>${TEAM}</string>
<key>destination</key><string>${upload ? 'upload' : 'export'}</string><key>signingStyle</key><string>automatic</string>
<key>testFlightInternalTestingOnly</key><true/><key>manageAppVersionAndBuildNumber</key><false/></dict></plist>
`);
    log(upload ? 'export + upload to App Store Connect' : 'export (ARCHIVE_ONLY=1: signed .ipa, no upload)');
    run('export', ['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', opts, '-exportPath', join(out, 'export'), ...auth]);
    return { archive, version, buildNumber: build, uploaded: upload, ...(upload ? {} : { ipa: join(out, 'export', `${SCHEME}.ipa`) }) };
  } finally {
    cleanup();
  }
}
