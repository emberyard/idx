#!/usr/bin/env node
// The main phone journeys, by testID, on the fixture build (EXPO_PUBLIC_PHONE_SHOTS=1), one throwaway simulator:
//   IDX_MOBILE_APP=<shots .app> node apps/mobile/scripts/maestro/journeys.mjs [outDir]
// Each journey sets its scene on the scene server, then runs its Maestro flow (scripts/maestro/journey-*.yaml). It also measures, from the app's own
// draw acknowledgements: cold start to the first drawn Inbox, and the time from asking for a chat scene to the chat being drawn.
// Writes RESULTS.md (pass/fail per journey, timings) to outDir. Shuts the simulator down and deletes it at the end, also on failure.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = process.env.IDX_MOBILE_APP;
if (!app) { console.error('IDX_MOBILE_APP is not set (a shots .app)'); process.exit(2); }
const outDir = resolve(process.argv[2] ?? join(tmpdir(), `idx-journeys-${Date.now()}`));
mkdirSync(outDir, { recursive: true });
const bundleId = JSON.parse(readFileSync(join(here, '../../app.json'), 'utf8')).expo.ios.bundleIdentifier;
const maestro = join(process.env.HOME ?? '', '.maestro/bin/maestro');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`[journeys] ${m}`);
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
};

/** Journey = scene + flow file. The flow only taps and asserts by testID. */
const JOURNEYS = [
  { id: 'home', scene: 'home', flow: 'journey-home.yaml', what: 'IDX-1113: the app opens on New chat; the menu button opens the chat list drawer' },
  { id: 'open', scene: 'drawer', flow: 'journey-open.yaml', what: 'The chat list drawer: Needs you first, New chat, Settings and Usage; the dimmed screen closes it' },
  { id: 'read', scene: 'chat', flow: 'journey-read.yaml', what: 'Read a chat: thread, the work line opens its steps' },
  { id: 'allow', scene: 'chat-low', flow: 'low-allow-undo.yaml', what: 'Answer a low request: Allow, then Undo before it is sent' },
  { id: 'deny', scene: 'chat-medium', flow: 'deny.yaml', what: 'Answer a medium request: Deny' },
  { id: 'send', scene: 'chat', flow: 'journey-send.yaml', what: 'Send a message from the composer' },
  { id: 'voice', scene: 'chat-voice-recording', flow: 'journey-voice.yaml', what: 'Voice note: the recording row shows time and Done; Cancel returns to the message box' },
  { id: 'nochat', scene: 'new', flow: 'owner-start-no-project.yaml', what: 'IDX-1113: start a chat with no project, no error' },
  { id: 'mode', scene: 'chat', flow: 'owner-mode.yaml', what: 'IDX-1113: change a chat\'s mode to Plan only and back; Run without asking is listed' },
  { id: 'bypass', scene: 'chat', flow: 'owner-bypass.yaml', what: 'IDX-1113: Run without asking from the phone: warning, confirmation on the phone, then on; back to Ask first needs none' },
  { id: 'sheets-chat', scene: 'chat', flow: 'owner-sheets-chat.yaml', what: 'IDX-1113: chat details, model and mode sheets keep their controls in reach' },
  { id: 'sheets-new', scene: 'new', flow: 'owner-sheets-new.yaml', what: 'IDX-1113: every New chat picker opens and closes' },
  { id: 'attach', scene: 'chat', flow: 'owner-attach.yaml', what: 'IDX-1113: attach a picture from the library, see its thumbnail, send it, see it in the thread' },
  { id: 'voice-engine', scene: 'settings', flow: 'owner-voice-engine.yaml', what: 'IDX-1113: choose the engine that writes a voice note down (this iPhone or the Mac)' },
  { id: 'table', scene: 'chat', flow: 'owner-table.yaml', what: 'IDX-1113: a wide table scrolls sideways in its own box' },
  { id: 'start', scene: 'new', flow: 'journey-start.yaml', what: 'Start a chat: type what to do, Start is enabled' },
];

function freePort() {
  return new Promise((ok, no) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); s.on('error', no); });
}
async function ask(port, path) {
  for (let i = 0; i < 3; i += 1) {
    try { return await fetch(`http://127.0.0.1:${port}${path}`, { headers: { connection: 'close' } }).then((r) => r.json()); } catch { await sleep(300); }
  }
  throw new Error(`scene server did not answer ${path}`);
}
async function waitAck(port, want, ms = 25_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await ask(port, '/status').catch(() => null);
    if (st?.acked === want) return Date.now() - t0;
    await sleep(50);
  }
  return null;
}

const runtime = JSON.parse(run('xcrun', ['simctl', 'list', 'runtimes', '-j'])).runtimes.filter((r) => r.isAvailable && r.platform === 'iOS').sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true })).at(-1);
let udid = null;
let server = null;
const results = [];
const timings = {};
try {
  const port = await freePort();
  server = spawn(process.execPath, [join(here, 'scene-server.mjs'), 'inbox'], { env: { ...process.env, EXPO_PUBLIC_SHOT_PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await sleep(500);
  udid = run('xcrun', ['simctl', 'create', `IDX journeys ${Date.now()}`, 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max', runtime.identifier]);
  run('xcrun', ['simctl', 'boot', udid]);
  run('xcrun', ['simctl', 'bootstatus', udid, '-b']);
  await sleep(Number(process.env.IDX_SHOTS_SETTLE_MS ?? 25_000));
  run('xcrun', ['simctl', 'install', udid, app]);
  run('xcrun', ['simctl', 'ui', udid, 'appearance', 'dark']);
  // Cold start: launch to the Inbox scene drawn (two frames presented after layout).
  const t0 = Date.now();
  run('xcrun', ['simctl', 'launch', udid, bundleId, '-IDX_SHOT_PORT', String(port)]);
  const first = await waitAck(port, 'inbox:1', 60_000);
  timings.coldStartMs = first === null ? null : Date.now() - t0;
  // Chat open: from asking for the chat scene to the chat drawn (the app polls the server, so this includes up to one poll interval).
  const opens = [];
  for (let i = 0; i < 5; i += 1) {
    const a = await ask(port, '/set?id=inbox'); await waitAck(port, `${a.id}:${a.n}`);
    const b = await ask(port, '/set?id=chat'); const ms = await waitAck(port, `${b.id}:${b.n}`);
    if (ms !== null) opens.push(ms);
  }
  timings.chatOpenMs = opens.sort((x, y) => x - y)[Math.floor(opens.length / 2)] ?? null;
  // IDX_JOURNEYS=read,send runs only those (a re-run after fixing one flow).
  const only = (process.env.IDX_JOURNEYS ?? '').split(',').filter(Boolean);
  for (const j of JOURNEYS.filter((x) => only.length === 0 || only.includes(x.id))) {
    const set = await ask(port, `/set?id=${j.scene}`);
    const drawn = await waitAck(port, `${set.id}:${set.n}`);
    if (drawn === null) { results.push({ ...j, ok: false, why: 'scene never drew' }); continue; }
    const r = spawnSync(maestro, ['--udid', udid, 'test', join(here, j.flow), '--format', 'junit', '--output', join(outDir, `${j.id}.xml`)], { encoding: 'utf8', env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1' } });
    spawnSync('xcrun', ['simctl', 'io', udid, 'screenshot', join(outDir, `${j.id}-end.png`)]);
    const ok = r.status === 0;
    results.push({ ...j, ok, why: ok ? '' : (r.stdout + r.stderr).split('\n').filter((l) => /fail|error|not visible|assert/i.test(l)).slice(0, 4).join(' / ') });
    log(`${ok ? 'PASS' : 'FAIL'} ${j.id}: ${j.what}`);
    // A fresh app per journey keeps one flow's taps out of the next (the scene server picks the scene again on launch).
    spawnSync('xcrun', ['simctl', 'terminate', udid, bundleId]);
    run('xcrun', ['simctl', 'launch', udid, bundleId, '-IDX_SHOT_PORT', String(port)]);
    await sleep(1500);
  }
  // Scroll measure: a 300-turn chat, swiped up and down; frames counted by the app itself each second.
  {
    const set = await ask(port, '/set?id=chat-long');
    await waitAck(port, `${set.id}:${set.n}`, 60_000);
    await sleep(1500);
    await ask(port, '/perf-read');
    const r = spawnSync(maestro, ['--udid', udid, 'test', join(here, 'scroll-long.yaml')], { encoding: 'utf8', env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1' } });
    const samples = await ask(port, '/perf-read');
    writeFileSync(join(outDir, 'scroll-samples.json'), JSON.stringify(samples, null, 1));
    const frames = samples.reduce((a, x) => a + x.frames, 0);
    const ms = samples.reduce((a, x) => a + x.ms, 0);
    timings.scroll = { ok: r.status === 0, seconds: Math.round(ms / 100) / 10, fps: ms ? Math.round((frames * 10000) / ms) / 10 : null, longGaps: samples.reduce((a, x) => a + x.long, 0), maxGapMs: samples.reduce((a, x) => Math.max(a, x.max), 0), screenRenders: samples.reduce((a, x) => a + (x.screen ?? 0), 0), rowRenders: samples.reduce((a, x) => a + (x.rows ?? 0), 0), proseRenders: samples.reduce((a, x) => a + (x.prose ?? 0), 0), over50: samples.filter((x) => x.max > 50).length };
  }
} finally {
  server?.kill();
  if (udid) { spawnSync('xcrun', ['simctl', 'shutdown', udid]); spawnSync('xcrun', ['simctl', 'delete', udid]); }
}
const lines = [
  '# Phone journeys (Maestro, fixture build, iPhone 17 Pro Max simulator, dark)', '',
  '| Journey | Result | Notes |', '|---|---|---|',
  ...results.map((r) => `| ${r.what} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.why.replaceAll('|', '/')} |`), '',
  `Cold start to first drawn Inbox: ${timings.coldStartMs ?? 'not measured'} ms (simulator, Release build, shared busy Mac).`,
  `Long chat scroll (300 turns, 12 swipes): ${timings.scroll ? `${timings.scroll.fps} JS frames/s over ${timings.scroll.seconds} s, ${timings.scroll.longGaps} gaps over 25 ms, longest ${timings.scroll.maxGapMs} ms, ${timings.scroll.over50} of ${Math.round(timings.scroll.seconds)} seconds had a pause over 50 ms; renders: chat ${timings.scroll.screenRenders}, rows ${timings.scroll.rowRenders}, markdown ${timings.scroll.proseRenders}${timings.scroll.ok ? '' : ' (swipe flow failed)'}` : 'not measured'}.`,
  `Chat drawn after it was asked for (median of 5, includes the fixture's poll interval): ${timings.chatOpenMs ?? 'not measured'} ms.`, '',
];
writeFileSync(join(outDir, 'RESULTS.md'), lines.join('\n'));
console.log(lines.join('\n'));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
