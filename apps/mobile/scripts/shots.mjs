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
import { createRequire } from 'node:module';

const { isSolidFrame, pngLumaStd, truncatedTexts } = createRequire(import.meta.url)('./frameGuard.cjs');

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(tmpdir(), `idx-mobile-shots-${Date.now()}`));
mkdirSync(outDir, { recursive: true });
const bundleId = JSON.parse(readFileSync(join(here, '../app.json'), 'utf8')).expo.ios.bundleIdentifier;
const sceneSrc = readFileSync(join(here, '../src/shots.tsx'), 'utf8');
const sceneBlock = sceneSrc.slice(sceneSrc.indexOf('export const SCENES'), sceneSrc.indexOf('function seed'));
const scenes = [...sceneBlock.matchAll(/^\s+(?:'([^']+)'|([A-Za-z][\w-]*)):\s*\{/gm)].map((m) => m[1] || m[2]).filter((id) => !process.env.SHOTS_ONLY || process.env.SHOTS_ONLY.split(',').includes(id));
if (scenes.length < (process.env.SHOTS_ONLY ? 1 : 5)) throw new Error('could not read scene ids from src/shots.tsx');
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
const shotPort = process.env.EXPO_PUBLIC_SHOT_PORT ?? '8765';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const made = [];
const failures = [];
let server;
try {
  server = spawn(process.execPath, [join(here, 'maestro/scene-server.mjs'), 'inbox'], {
    env: { ...process.env, EXPO_PUBLIC_SHOT_PORT: shotPort },
    stdio: 'ignore',
  });
  const up = Date.now() + 10_000;
  while (Date.now() < up) {
    try { await fetch(`http://127.0.0.1:${shotPort}/status`); break; } catch { await sleep(100); }
  }
  for (const phone of phones) {
    const udid = run('xcrun', ['simctl', 'create', `IDX shots ${phone.name}`, phone.type, runtime.identifier]);
    made.push(udid);
    run('xcrun', ['simctl', 'boot', udid]);
    run('xcrun', ['simctl', 'bootstatus', udid, '-b']);
    run('xcrun', ['simctl', 'install', udid, app]);
    for (const appearance of ['dark', 'light']) {
      run('xcrun', ['simctl', 'ui', udid, 'appearance', appearance]);
      await sleep(400);
      for (const scene of scenes) {
        let posted = null;
        for (let i = 0; i < 4 && !posted; i += 1) {
          try { posted = await fetch(`http://127.0.0.1:${shotPort}/scene`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: scene }) }).then((r) => r.json()); }
          catch { await sleep(300); }
        }
        if (!posted?.n) { failures.push(`${scene} ${appearance} ${phone.name}: scene server did not answer`); log(`FAIL scene server for ${scene}`); continue; }
        const want = `${scene}:${posted.n}`;
        spawnSync('xcrun', ['simctl', 'terminate', udid, bundleId], { encoding: 'utf8' });
        run('xcrun', ['simctl', 'launch', udid, bundleId]);
        const file = join(outDir, `${scene}-${appearance}-${phone.name.replaceAll(' ', '-')}.png`);
        let ok = false;
        let why = 'no settle ack';
        for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
          const deadline = Date.now() + 25_000;
          let settled = false;
          while (Date.now() < deadline) {
            await sleep(400);
            try {
              const status = await fetch(`http://127.0.0.1:${shotPort}/status`).then((r) => r.json());
              if (status.acked === want) { settled = true; break; }
            } catch { /* server still coming up */ }
          }
          if (!settled) { why = `no settle ack for ${scene}`; spawnSync('xcrun', ['simctl', 'terminate', udid, bundleId]); run('xcrun', ['simctl', 'launch', udid, bundleId]); continue; }
          await sleep(500);
          run('xcrun', ['simctl', 'io', udid, 'screenshot', file]);
          let std;
          try { std = pngLumaStd(readFileSync(file)); } catch (e) { why = `picture unreadable: ${e.message}`; continue; }
          if (isSolidFrame(readFileSync(file))) { why = `solid frame std=${std.toFixed(2)}`; await sleep(700); continue; }
          // Cut text is read from layout (the app measured each Text against its lines), never from the accessibility text, which keeps the full string.
          const status = await fetch(`http://127.0.0.1:${shotPort}/status`).then((r) => r.json()).catch(() => null);
          if (!status) { why = 'scene server did not answer for the layout check'; continue; }
          const cut = truncatedTexts(status);
          if (cut.length) { why = `text cut on screen: ${cut.join(' | ')}`; continue; }
          ok = true;
        }
        if (!ok) { failures.push(`${file}: ${why}`); log(`FAIL ${file}: ${why}`); }
        else log(file);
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
if (failures.length) {
  writeFileSync(join(outDir, 'FAILED.md'), `Scenes that failed a check:\n${failures.map((f) => `- ${f}`).join('\n')}\n`);
  console.error(failures.join('\n'));
  process.exit(1);
}
