#!/usr/bin/env node
// Simulator build of the fixture shots root. No Apple account and no distribution certificate.
// Signing is the local ad-hoc identity "-" (Sign to Run Locally). Unsigned builds drop entitlements.
// Release embeds the JS bundle, so the simulator runs without Metro.
//
//   pnpm --dir apps/mobile shots:build
//   IDX_MOBILE_APP=<printed .app> node apps/mobile/scripts/shots.mjs <outDir>
//
// The scene server port is chosen per run by shots.mjs and passed to the app as a launch argument; EXPO_PUBLIC_SHOT_PORT is only the fallback.
// ios/ is generated and gitignored. Derived data stays out of the repo (IDX_SHOTS_DERIVED or a temp dir).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const derived = resolve(process.env.IDX_SHOTS_DERIVED ?? join(tmpdir(), 'mobile-shots-derived'));
const config = JSON.parse(readFileSync(join(app, 'app.json'), 'utf8')).expo;
const scheme = config.name;
const env = {
  ...process.env,
  CI: '1',
  LANG: 'en_US.UTF-8',
  EXPO_PUBLIC_PHONE_SHOTS: '1',
  EXPO_PUBLIC_SHOT_PORT: process.env.EXPO_PUBLIC_SHOT_PORT ?? '8765',
};
// A Ruby version manager on PATH makes Homebrew's pod load the wrong rexml. Match the phone release script.
delete env.GEM_PATH;
delete env.GEM_HOME;
delete env.RUBYOPT;
delete env.RUBYLIB;
// CocoaPods: IDX_POD, else the one in Homebrew's bin (an old pod on PATH is common), else pod on PATH. The choice is printed.
function findPod() {
  if (process.env.IDX_POD) return process.env.IDX_POD;
  const brew = spawnSync('brew', ['--prefix'], { encoding: 'utf8' });
  const prefix = brew.status === 0 ? brew.stdout.trim() : '';
  if (prefix && existsSync(join(prefix, 'bin', 'pod'))) {
    env.PATH = `${join(prefix, 'bin')}:${env.PATH ?? ''}`;
    return join(prefix, 'bin', 'pod');
  }
  return 'pod';
}
const pod = findPod();

const log = (m) => console.log(`[shots-build] ${m}`);
mkdirSync(derived, { recursive: true });

if (!existsSync(join(app, 'ios', `${scheme}.xcworkspace`))) {
  log('expo prebuild --platform ios (generated ios/, not committed)');
  execFileSync('npx', ['expo', 'prebuild', '--platform', 'ios', '--no-install'], { cwd: app, env, stdio: 'inherit' });
}
if (!existsSync(join(app, 'ios', 'Pods'))) {
  log(`pod install (${pod}, ${spawnSync(pod, ['--version'], { encoding: 'utf8', env }).stdout.trim() || 'version unknown'})`);
  execFileSync(pod, ['install'], { cwd: join(app, 'ios'), env, stdio: 'inherit' });
}

log(`xcodebuild ${scheme} Release iphonesimulator`);
const r = spawnSync('xcodebuild', [
  '-workspace', join(app, 'ios', `${scheme}.xcworkspace`),
  '-scheme', scheme,
  '-configuration', 'Release',
  '-sdk', 'iphonesimulator',
  '-destination', 'generic/platform=iOS Simulator',
  '-derivedDataPath', derived,
  // One Mac runs many builds at once: cap the compile jobs (IDX_XCODE_JOBS, default 8) so one build never takes every core.
  '-jobs', String(process.env.IDX_XCODE_JOBS ?? 8),
  'CODE_SIGN_IDENTITY=-',
  'CODE_SIGNING_REQUIRED=NO',
  'CODE_SIGNING_ALLOWED=YES',
  'DEVELOPMENT_TEAM=',
  'COMPILER_INDEX_STORE_ENABLE=NO',
  'build',
], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (r.status !== 0) {
  const errors = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.split('\n').filter((l) => /error:|requires a provisioning|Signing|Development Team/i.test(l)).slice(0, 30);
  console.error(errors.join('\n') || (r.stderr ?? '').slice(-2000));
  console.error('[shots-build] stopped. If this asked for an Apple account or a signing certificate, do not retry with credentials.');
  process.exit(r.status ?? 1);
}
const built = join(derived, 'Build', 'Products', 'Release-iphonesimulator', `${scheme}.app`);
if (!existsSync(built)) {
  console.error(`[shots-build] build finished but ${built} is missing`);
  process.exit(1);
}
console.log(built);
