#!/usr/bin/env node
// Headless shots of the native phone app on an iPhone 17 Pro Max and an iPhone SE (3rd generation) (iPhone 17 Pro on request).
// Dark and light. Uses xcrun simctl only (Simulator.app stays closed) and the existing Maestro binary
// when a flow is asked for. The app must already be a simulator build with EXPO_PUBLIC_PHONE_SHOTS=1
// so src/shots.tsx is the root (apps/mobile/index.ts). This script does not run expo prebuild or xcodebuild.
//
//   IDX_MOBILE_APP=/path/to/IDX.app node apps/mobile/scripts/shots.mjs [outDir] [--scenes a,b] [--phone SE|Pro] [--theme dark|light]
//
// Every scene id in src/shots-scene-ids.json (a test keeps it equal to the keys of SCENES in src/shots.tsx); an id that is not one is refused.
// The scene server is scripts/maestro/scene-server.mjs, on a free port chosen per run and handed to the app as a launch argument.
// A picture is kept only when the app said the scene was drawn AND the picture's body is not one flat colour (decoded here, scripts/png-frame.cjs).
// Appearance is `xcrun simctl ui <udid> appearance`.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { bannerUp, bodyStats } = createRequire(import.meta.url)('./png-frame.cjs');
const outDir = resolve(process.argv[2] ?? join(tmpdir(), `idx-mobile-shots-${Date.now()}`));
mkdirSync(outDir, { recursive: true });
const bundleId = JSON.parse(readFileSync(join(here, '../app.json'), 'utf8')).expo.ios.bundleIdentifier;
const scenes = JSON.parse(readFileSync(join(here, '../src/shots-scene-ids.json'), 'utf8'));
if (!Array.isArray(scenes) || scenes.length < 5) throw new Error('could not read scene ids from src/shots-scene-ids.json');
const args = process.argv.slice(3);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
// --scenes a,b or IDX_SHOTS_SCENES=a,b limits the run (a before/after pair for one change); unset = every scene.
const only = (flag('scenes') ?? process.env.IDX_SHOTS_SCENES)?.split(',').map((x) => x.trim()).filter(Boolean);
const unknown = (only ?? []).filter((id) => !scenes.includes(id));
if (unknown.length > 0 && !args.includes('--allow-unknown')) {
  console.error(`Unknown scene id(s): ${unknown.join(', ')}. Known: ${scenes.join(', ')}`);
  process.exit(2);
}
const runScenes = only ?? scenes;
// The owner's own phone is the largest Pro Max, so it comes first; the small SE checks nothing breaks; the Pro is there on request (--phone Pro).
const allPhones = [
  { name: 'iPhone 17 Pro Max', short: 'Max', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max' },
  { name: 'iPhone SE', short: 'SE', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation' },
  { name: 'iPhone 17 Pro', short: 'Pro', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro' },
  // 393 pt and 430 pt wide: the widths the phone drawing is checked at (on request: --phone P16, --phone Plus).
  { name: 'iPhone 16', short: 'P16', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16' },
  { name: 'iPhone 16 Plus', short: 'Plus', type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Plus' },
];
const ON_REQUEST = new Set(['Pro', 'P16', 'Plus']);
const phones = allPhones.filter((p) => (flag('phone') ? p.short === flag('phone') : !ON_REQUEST.has(p.short)));
const themes = ['dark', 'light'].filter((t) => !flag('theme') || t === flag('theme'));
// --content-size accessibility-extra-extra-large (and the other iOS sizes): the picture of large Dynamic Type; the file name says the size.
const contentSize = flag('content-size');
// IDX-1354: --long draws every scene with long names (project, chat title, branch, file path, account, model, Mac); the file name says -long.
const longNames = args.includes('--long');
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
/** IDX-1343: smallest allowed values (points) for what the app measures: the decision card clear of the message box with the thread at its end, and Always allow a full touch target set apart from Deny / Allow. */
const MEASURE_RULES = { cardToComposer: 12, alwaysHeight: 44, alwaysGapBelowAnswers: 16 };
const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once('error', no);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const made = [];
const failed = [];
let server;
const runId = `${process.pid}`;
function cleanup() {
  if (server) server.kill();
  for (const udid of made.splice(0)) {
    spawnSync('xcrun', ['simctl', 'shutdown', udid]);
    spawnSync('xcrun', ['simctl', 'delete', udid]);
  }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

/** Starts the scene server on a free port and returns the port it really bound (it exits, and we say so, when it cannot). */
async function startServer(port) {
  server = spawn(process.execPath, [join(here, 'maestro/scene-server.mjs'), 'inbox'], { env: { ...process.env, EXPO_PUBLIC_SHOT_PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
  const dead = new Promise((_, no) => server.once('exit', (c) => no(new Error(`scene server exited (${c}) on port ${port}`))));
  const up = new Promise((ok) => server.stdout.on('data', (d) => { if (String(d).startsWith(`port ${port}`)) ok(); }));
  await Promise.race([up, dead, sleep(5000).then(() => { throw new Error(`scene server did not start on port ${port}`); })]);
}
/**
 * One request to the scene server. A fresh connection each time (simctl work between scenes outlives a kept-alive socket, which then
 * resets and used to kill the whole run), and three tries before giving up.
 */
async function ask(port, path) {
  let last;
  for (let i = 0; i < 3; i += 1) {
    try { return await fetch(`http://127.0.0.1:${port}${path}`, { headers: { connection: 'close' } }).then((r) => r.json()); } catch (e) { last = e; await sleep(300); }
  }
  throw last;
}
const status = (port) => ask(port, '/status');

try {
  const port = await freePort();
  await startServer(port);
  log(`scene server on 127.0.0.1:${port}`);
  for (const phone of phones) {
    const udid = run('xcrun', ['simctl', 'create', `IDX shots ${runId} ${phone.name}`, phone.type, runtime.identifier]);
    made.push(udid);
    run('xcrun', ['simctl', 'boot', udid]);
    run('xcrun', ['simctl', 'bootstatus', udid, '-b']);
    // A fresh simulator shows a system banner (an iOS feature introduction) some seconds after boot; let it come and go before any picture.
    await sleep(Number(process.env.IDX_SHOTS_SETTLE_MS ?? 25_000));
    run('xcrun', ['simctl', 'install', udid, app]);
    // One English keyboard and no keyboard tours: a picture with the keyboard up must show the app, not an iOS introduction.
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', '-g', 'AppleKeyboards', '-array', 'en_US@sw=QWERTY;hw=Automatic']);
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.keyboard.preferences', 'DidShowContinuousPathIntroduction', '-bool', 'true']);
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.keyboard.preferences', 'KeyboardDidShowProductivityTutorial', '-bool', 'true']);
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.Preferences', 'DidShowMultilingualKeyboardIntroduction', '-bool', 'true']);
    // English only (a Mac with a second input language hands it to a new simulator, which then shows a two-language keyboard tour).
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', '-g', 'AppleLanguages', '-array', 'en-US']);
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', '-g', 'AppleLocale', 'en_US']);
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.keyboard.preferences', 'DidShowMultilingualKeyboardIntroduction', '-bool', 'true']);
    spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.Preferences', 'KeyboardsCurrentAndNext', '-array', 'en_US@sw=QWERTY;hw=Automatic']);
    for (const appearance of themes) {
      run('xcrun', ['simctl', 'ui', udid, 'appearance', appearance]);
      if (contentSize) run('xcrun', ['simctl', 'ui', udid, 'content_size', contentSize]);
      // One app launch per phone and theme; each scene is a /set on the server (the app polls it and redraws). The first launch is the cold start.
      spawnSync('xcrun', ['simctl', 'terminate', udid, bundleId], { encoding: 'utf8' });
      run('xcrun', ['simctl', 'launch', udid, bundleId, '-IDX_SHOT_PORT', String(port), ...(longNames ? ['-IDX_SHOT_LONG', '1'] : [])]);
      for (const scene of runScenes) {
        const label = `${scene} on ${phone.name} ${appearance}`;
        const set = await ask(port, `/set?id=${encodeURIComponent(scene)}`);
        const want = `${set.id}:${set.n}`;
        const deadline = Date.now() + 25_000;
        let settled = false;
        let refused = null;
        while (Date.now() < deadline) {
          await sleep(300);
          try {
            const st = await status(port);
            if (st.acked === want) { settled = true; break; }
            if (st.failed?.id === want) { refused = st.failed.why; break; }
          } catch { /* server still answering */ }
        }
        if (!settled) {
          // A scene that never drew must not leave a picture behind: it would pass as evidence.
          failed.push(`${label}: ${refused ?? 'no draw ack'}`);
          log(`FAIL: ${label}: ${refused ?? 'no draw ack'}; no picture taken`);
          continue;
        }
        // IDX-1343: optional extra wait after the draw ack, so a thread that scrolls after drawing is pictured where it settles.
        const afterAck = Number(process.env.IDX_SHOTS_AFTER_ACK_MS ?? 0);
        if (afterAck > 0) await sleep(afterAck);
        const file = join(outDir, `${scene}-${appearance}${longNames ? '-long' : ''}${contentSize ? `-${contentSize}` : ''}-${phone.name.replaceAll(' ', '-')}.png`);
        let stats = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          run('xcrun', ['simctl', 'io', udid, 'screenshot', file]);
          // A system banner over the top: wait for it to slide away (about 5 s) and take the picture again.
          for (let wait = 0; wait < 4 && bannerUp(readFileSync(file), appearance); wait += 1) {
            log(`system banner over ${label}; waiting`);
            await sleep(4000);
            run('xcrun', ['simctl', 'io', udid, 'screenshot', file]);
          }
          stats = bodyStats(readFileSync(file));
          if (!stats.blank) break;
          await sleep(700);
        }
        if (stats.blank) {
          rmSync(file, { force: true });
          failed.push(`${label}: picture is one flat colour (luma ${stats.min} to ${stats.max}) after 3 tries`);
          log(`FAIL: ${label}: flat picture; removed`);
          continue;
        }
        // Cut text is a layout fact the app measured (src/truncation.ts), never the accessibility text, which keeps the whole string.
        const cut = await status(port).then((st) => (Array.isArray(st.truncated) ? st.truncated : []), () => null);
        if (cut === null) { failed.push(`${label}: scene server did not answer the cut-text check`); continue; }
        // IDX-1354: the app measures its own layout (every kit target and fixed bar, the safe-area insets, the keyboard) and checks the rules in
        // src/layoutRules.ts: targets under 44 pt, targets under 8 pt apart, a bar's control under the status bar, the home indicator or the keyboard.
        const asked = await ask(port, '/layout-req').then((r) => r.layout, () => null);
        let layout = null;
        for (let i = 0; asked !== null && i < 25 && !layout; i += 1) {
          await sleep(200);
          const st = await status(port).catch(() => null);
          if (st?.layout?.req === asked) layout = st.layout;
        }
        if (!layout) { failed.push(`${label}: the app did not answer the layout check`); log(`FAIL: ${label}: no layout answer`); }
        else writeFileSync(file.replace(/\.png$/, '.layout.json'), JSON.stringify({ cut, ...layout }, null, 2));
        const rules = layout?.findings ?? [];
        if (cut.length > 0) { failed.push(`${label}: text cut on screen: ${cut.join(' | ')}`); log(`FAIL: ${label}: text cut: ${cut.join(' | ')}`); }
        if (rules.length > 0) { failed.push(`${label}: layout: ${rules.map((f) => `${f.kind} ${f.text}`).join(' | ')}`); log(`FAIL: ${label}: layout: ${rules.length} finding(s)`); }
        if (cut.length > 0 || rules.length > 0) continue;
        // IDX-1343: layout numbers the app measured (points). Kept beside the picture; a broken rule fails it.
        const measures = await status(port).then((st) => st.measures ?? {}, () => ({}));
        if (Object.keys(measures).length > 0) {
          writeFileSync(file.replace(/\.png$/, '.measures.json'), JSON.stringify(measures, null, 2));
          log(`${label}: measured ${JSON.stringify(measures)}`);
          const broken = Object.entries(MEASURE_RULES).filter(([name, min]) => typeof measures[name] === 'number' && measures[name] < min).map(([name, min]) => `${name} ${measures[name]} pt < ${min} pt`);
          if (broken.length > 0) { failed.push(`${label}: ${broken.join(', ')}`); log(`FAIL: ${label}: ${broken.join(', ')}`); continue; }
        }
        log(`${file} (body luma ${stats.min} to ${stats.max})`);
      }
    }
    // One simulator at a time: this phone is done, so it is shut down and deleted before the next one boots (the Mac is shared).
    spawnSync('xcrun', ['simctl', 'shutdown', udid]);
    spawnSync('xcrun', ['simctl', 'delete', udid]);
    made.splice(made.indexOf(udid), 1);
  }
} finally {
  cleanup();
}
if (failed.length > 0) {
  const text = `Scenes that did not make a usable picture (no picture kept):\n${failed.map((f) => `- ${f}`).join('\n')}\n`;
  writeFileSync(join(outDir, 'FAILED.md'), text);
  console.error(text);
  process.exitCode = 1;
} else {
  rmSync(join(outDir, 'FAILED.md'), { force: true });
  log(`all scenes drawn (${runScenes.length} per phone and appearance)`);
}
