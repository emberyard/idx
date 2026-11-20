#!/usr/bin/env node
// Headless shots of the native phone app on an iPhone SE (3rd generation) and an iPhone 16 Pro.
// Dark and light. Uses xcrun simctl only (Simulator.app stays closed) and the existing Maestro binary
// when a flow is asked for. The app must already be a simulator build with EXPO_PUBLIC_PHONE_SHOTS=1
// so src/shots.tsx is the root (apps/mobile/index.ts). This script does not run expo prebuild or xcodebuild.
//
//   IDX_MOBILE_APP=/path/to/IDX.app node apps/mobile/scripts/shots.mjs [outDir]
//
// Every key of SCENES in src/shots.tsx, read from that file.
// The scene server is scripts/maestro/scene-server.mjs. Appearance is `xcrun simctl ui <udid> appearance`.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(tmpdir(), `idx-mobile-shots-${Date.now()}`));
mkdirSync(outDir, { recursive: true });
const bundleId = JSON.parse(readFileSync(join(here, '../app.json'), 'utf8')).expo.ios.bundleIdentifier;
const sceneSrc = readFileSync(join(here, '../src/shots.tsx'), 'utf8');
const sceneBlock = sceneSrc.slice(sceneSrc.indexOf('export const SCENES'), sceneSrc.indexOf('function seed'));
const allScenes = [...sceneBlock.matchAll(/^\s+(?:'([^']+)'|([A-Za-z][\w-]*)):\s*\{/gm)].map((m) => m[1] || m[2]);
if (allScenes.length < 5) throw new Error('could not read scene ids from src/shots.tsx');
// IDX_SHOTS_SCENES=a,b limits the run to those scenes (a before/after pair for one change); unset = every scene.
// The port is compiled into the app (EXPO_PUBLIC_SHOT_PORT at build time); IDX_SHOTS_PORT must match it so parallel runs do not share a scene server.
const shotPort = process.env.IDX_SHOTS_PORT ?? '8765';
const only = (process.env.IDX_SHOTS_SCENES ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const unknown = only.filter((x) => !allScenes.includes(x));
if (unknown.length > 0) throw new Error(`unknown scene id: ${unknown.join(', ')}`);
const scenes = only.length > 0 ? allScenes.filter((x) => only.includes(x)) : allScenes;
const phones = [
  { name: 'iPhone SE', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation' },
  { name: 'iPhone 16 Pro', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro' },
];
const missing = [];
const app = process.env.IDX_MOBILE_APP;
if (!app || !existsSync(app)) {
  missing.push('IDX_MOBILE_APP is unset or not a built .app. apps/mobile/ios is not in the repo, so there is no simulator binary.');
  missing.push('A shots build needs EXPO_PUBLIC_PHONE_SHOTS=1 (apps/mobile/index.ts loads ShotApp only then) plus `npx expo prebuild --platform ios` and an xcodebuild for the simulator. This script does not start that build.');
}
const sim = spawnSync('xcrun', ['simctl', 'list', 'runtimes', '-j'], { encoding: 'utf8' });
if (sim.status !== 0) missing.push(`xcrun simctl failed: ${sim.stderr || sim.stdout}`);
let runtime = null;
if (sim.status === 0) {
  const runtimes = JSON.parse(sim.stdout).runtimes.filter((r) => r.isAvailable && r.platform === 'iOS');
  runtime = runtimes.sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true })).at(-1) ?? null;
  if (!runtime) missing.push('No available iOS simulator runtime (Xcode > Settings > Components).');
}
const maestro = join(process.env.HOME ?? '', '.maestro/bin/maestro');
const note = {
  outDir,
  have: {
    simctl: sim.status === 0,
    runtime: runtime?.identifier ?? null,
    deviceTypes: phones.map((p) => p.type),
    maestro: existsSync(maestro),
    sceneServer: existsSync(join(here, 'maestro/scene-server.mjs')),
    shotsSource: existsSync(join(here, '../src/shots.tsx')),
  },
  missing,
};
writeFileSync(join(outDir, 'ios-capture.json'), JSON.stringify(note, null, 2));
if (missing.length) {
  const text = [
    '# iOS capture',
    '',
    'Headless tooling that is present:',
    `- simctl: ${note.have.simctl ? 'yes' : 'no'}`,
    `- newest iOS runtime: ${note.have.runtime ?? 'none'}`,
    `- device types: ${phones.map((p) => p.name).join(', ')}`,
    `- maestro: ${note.have.maestro ? maestro : 'not installed'}`,
    '- scene server: apps/mobile/scripts/maestro/scene-server.mjs',
    '',
    'Missing, so no pictures were taken:',
    ...missing.map((line) => `- ${line}`),
    '',
  ].join('\n');
  writeFileSync(join(outDir, 'MISSING.md'), text);
  console.error(text);
  process.exit(2);
}

const log = (m) => console.log(`[mobile-shots] ${m}`);
const run = (cmd, argv) => {
  const r = spawnSync(cmd, argv, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')}: ${(r.stderr || r.stdout).split('\n')[0]}`);
  return r.stdout.trim();
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const made = [];
let server;
try {
  server = spawn(process.execPath, [join(here, 'maestro/scene-server.mjs'), 'inbox'], {
    env: { ...process.env, EXPO_PUBLIC_SHOT_PORT: shotPort },
    stdio: 'ignore',
  });
  for (const phone of phones) {
    const udid = run('xcrun', ['simctl', 'create', `IDX shots ${phone.name}`, phone.type, runtime.identifier]);
    made.push(udid);
    run('xcrun', ['simctl', 'boot', udid]);
    run('xcrun', ['simctl', 'bootstatus', udid, '-b']);
    run('xcrun', ['simctl', 'install', udid, app]);
    for (const appearance of ['dark', 'light']) {
      run('xcrun', ['simctl', 'ui', udid, 'appearance', appearance]);
      for (const scene of scenes) {
        server.kill();
        await sleep(200);
        server = spawn(process.execPath, [join(here, 'maestro/scene-server.mjs'), scene], {
          env: { ...process.env, EXPO_PUBLIC_SHOT_PORT: shotPort },
          stdio: 'ignore',
        });
        await sleep(300);
        spawnSync('xcrun', ['simctl', 'terminate', udid, bundleId], { encoding: 'utf8' });
        run('xcrun', ['simctl', 'launch', udid, bundleId]);
        const want = `${scene}:1`;
        const deadline = Date.now() + 25_000;
        let settled = false;
        while (Date.now() < deadline) {
          await sleep(400);
          try {
            const status = await fetch(`http://127.0.0.1:${shotPort}/status`).then((r) => r.json());
            if (status.acked === want) { settled = true; break; }
          } catch { /* server still coming up */ }
        }
        if (!settled) log(`no settle ack for ${scene} on ${phone.name} ${appearance}; capturing anyway`);
        const file = join(outDir, `${scene}-${appearance}-${phone.name.replaceAll(' ', '-')}.png`);
        run('xcrun', ['simctl', 'io', udid, 'screenshot', file]);
        log(file);
      }
    }
  }
} finally {
  if (server) server.kill();
  for (const udid of made) {
    spawnSync('xcrun', ['simctl', 'shutdown', udid]);
    spawnSync('xcrun', ['simctl', 'delete', udid]);
  }
}
