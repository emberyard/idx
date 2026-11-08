#!/usr/bin/env node
// Streaming feel on a long thread (chat vs the CLI): frame gaps, stick-to-bottom, scroll-up while streaming, selection while streaming,
// layout shift of rows above the stream. REAL Claude driver on a fake `claude` that streams markdown (scripts/live/fake-claude-md-stream.mjs).
//   node scripts/live/chat-stream-dogfood.mjs [outDir]      (after `pnpm build`; through scripts/live/live-lock.sh)
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, killLeftovers, launch, log, rendererFor, ROOT, sleep, stallWatch, until, watchUntilEnds, openAllProjects, livePorts } from './lib.mjs';
import { press, pressNamed, seedMessy, typeText } from './dogfood-lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-stream-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-stream-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const obs = {};
const note = (k, v) => { obs[k] = v; log(k, JSON.stringify(v).slice(0, 220)); };
const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-md-stream.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
// 180 chunks of 6 cover the whole markdown answer, including "Done. The tests pass." (165 stopped before that sentence).
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_DELTAS: '180', FAKE_DELTA_EVERY_MS: '16', FAKE_CHUNK: '6', FAKE_FIRST_MS: '300' };

let run;
let host;
const stopWatch = stallWatch(120000, async () => { try { run?.app.kill('SIGKILL'); } catch { /* gone */ } });
try {
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'streamfood' });
  host.close(); await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES ('long', ?, 'personal', 'claude', 'long messy session', 'idle', NULL, ?, ?, ?)`).run(proj.id, now - 60000, now - 60000, now - 60000);
  seedMessy(db, 'long', { turns: 60 });
  db.close();

  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const size = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
  await size(1440, 960);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(500);
  await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /long messy/i.test(b.innerText))?.click()`);
  await until('long chat', () => M.eval(`/Finished step/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  const sc = `document.querySelector('[data-transcript-scroller]')`;
  const box = `document.querySelector('[data-testid=composer-slot] textarea')`;
  const toBottom = () => M.eval(`(() => { const s = ${sc}; s.scrollTop = s.scrollHeight; })()`);

  // The recorder: per frame gap, distance from the bottom, and the position of an anchor row above the stream (layout shift).
  const RECORDER = `(() => { const s = ${sc}; const anchor = [...document.querySelectorAll('[role=log] [data-user-row]')].at(-1);
    const rec = { frames: 0, gaps: [], bottomGap: [], shifts: 0, maxShift: 0, last: performance.now(), anchorY: anchor ? anchor.getBoundingClientRect().top + s.scrollTop : 0, stop: false, scrollTops: [] };
    const step = (t) => { const gap = t - rec.last; rec.last = t; rec.frames++; rec.gaps.push(gap); rec.bottomGap.push(s.scrollHeight - s.scrollTop - s.clientHeight); rec.scrollTops.push(s.scrollTop);
      if (anchor && anchor.isConnected) { const y = anchor.getBoundingClientRect().top + s.scrollTop; const d = Math.abs(y - rec.anchorY); if (d > 1) { rec.shifts++; rec.maxShift = Math.max(rec.maxShift, d); rec.anchorY = y; } }
      if (!rec.stop) requestAnimationFrame(step); };
    requestAnimationFrame(step); window.__rec = rec; })()`;
  const readRec = () => M.eval(`(() => { const r = window.__rec; r.stop = true; const g = r.gaps.slice(2).sort((a, b) => a - b); const q = (p) => +g[Math.min(g.length - 1, Math.floor(g.length * p))].toFixed(1);
    return { frames: r.frames, gapMedian: q(0.5), gapP95: q(0.95), gapMax: +g.at(-1).toFixed(1), over33: g.filter((x) => x > 33).length, over50: g.filter((x) => x > 50).length, maxBottomGap: Math.max(...r.bottomGap), firstGaps: r.bottomGap.slice(0, 40).map(Math.round), over8: r.bottomGap.filter((x) => x > 8).length, anchorShifts: r.shifts, maxAnchorShift: +r.maxShift.toFixed(1) }; })()`);
  // Stop is data-stop (its name is the button text). A text stream says "Writing the answer" on the live line.
  // Main's selectors stay: aria-label Stop, the old test id, the turn mark, the live line, Working and Thinking.
  const streaming = () => M.eval(`!!document.querySelector('[data-stop], [aria-label*="Stop"], [data-testid=stop-button], [data-turn-working], [data-testid=live-status]') || /Working|Thinking|Writing the answer/.test((document.querySelector('main')?.innerText ?? '') + document.body.innerText)`);
  const send = async (text) => { await M.eval(`${box}.focus()`); await typeText(M, text); await pressNamed(M, 'Enter'); };
  // A long finished reply keeps its tail under "Rest of reply". The sentence is still the end of the answer; open that fold to read it.
  const waitDone = async () => {
    await until('turn done', () => M.eval(`(() => {
      const log = document.querySelector('[role=log]');
      if (/Done\\. The tests pass\\./.test(log?.innerText ?? '')) return true;
      log?.querySelector('[data-long-reply=folded] button')?.click();
      return false;
    })()`), 20000);
    await sleep(600);
  };

  // 1. follow while streaming (idle at the bottom, send, watch)
  await toBottom(); await sleep(300);
  await M.eval(RECORDER);
  await send('stream one');
  await watchUntilEnds('follow', streaming, { startMs: 15000, minMs: 400, maxMs: 8000 });
  note('stream.follow', await readRec());
  await waitDone();

  // 2. scroll up mid-stream: no yank back
  await toBottom(); await sleep(300);
  await M.eval(RECORDER);
  await send('stream two');
  await until('streaming', streaming, 15000);
  await M.eval(`(() => { const s = ${sc}; s.scrollTop -= 700; window.__upAt = s.scrollTop; })()`);
  await watchUntilEnds('stayed up', streaming, { startMs: 2000, minMs: 300, maxMs: 4000 });
  const up = await M.eval(`(() => { const s = ${sc}; return { stayed: Math.abs(s.scrollTop - window.__upAt) < 3, now: Math.round(s.scrollTop), at: Math.round(window.__upAt), pill: /Latest|New|Jump/i.test(document.querySelector('main')?.innerText ?? '') }; })()`);
  note('stream.scrollUp', { ...up, rec: await readRec() });
  await waitDone();

  // 3. selection mid-stream
  await toBottom(); await sleep(300);
  await M.eval(`(() => { const p = [...document.querySelectorAll('[role=log] p')].at(-3); const r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); window.__sel = getSelection().toString(); })()`);
  await host.call('session.send', { id: 'long', input: { text: 'stream three', attachments: [] } });
  await watchUntilEnds('selection during the stream', streaming, { startMs: 15000, minMs: 300, maxMs: 4000 });
  note('stream.selection', await M.eval(`({ before: window.__sel.slice(0, 30), kept: getSelection().toString() === window.__sel })`));
  await waitDone();

  // 4. 4K frame gaps
  await size(2560, 1440);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false });
  await toBottom(); await sleep(400);
  await M.eval(RECORDER);
  await send('stream four');
  await watchUntilEnds('4k', streaming, { startMs: 15000, minMs: 400, maxMs: 8000 });
  note('stream.4k2x', await readRec());
  await M.shot(join(OUT, 'stream-4k.png'));
  await waitDone();
  await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });

  // 5. input stays responsive while streaming (typing latency)
  await size(1440, 960); await toBottom(); await sleep(300);
  await M.eval(`(() => { window.__lat = []; let t0 = 0; addEventListener('keydown', (e) => { t0 = e.timeStamp; }, true);
    addEventListener('input', () => { if (!t0) return; const k = t0; t0 = 0; requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - k); ch.port2.postMessage(0); }); }, true); })()`);
  await send('stream five');
  await sleep(700);
  await M.eval(`${box}.focus()`);
  for (const ch of 'typing while it streams ok') { await press(M, ch, { text: ch }); await sleep(60); }
  const lat = (await M.eval('window.__lat')).sort((a, b) => a - b);
  note('stream.typingWhileStreamingMs', { n: lat.length, median: +lat[Math.floor(lat.length / 2)]?.toFixed(1), p95: +lat[Math.floor(lat.length * 0.95)]?.toFixed(1), max: +lat.at(-1)?.toFixed(1) });
  await waitDone();
  writeFileSync(join(OUT, 'stream.json'), JSON.stringify(obs, null, 2));
  console.log('OBS ' + JSON.stringify(obs));
} catch (err) {
  console.error('FAILED', err);
  writeFileSync(join(OUT, 'stream.json'), JSON.stringify(obs, null, 2));
  process.exitCode = 1;
} finally {
  stopWatch();
  // IDX-1143: the host outlives its app on purpose, so its socket kept this process alive after the measurements (a 30 minute hang).
  try { host?.close(); } catch { /* closed */ }
  if (run) await run.close().catch(() => {});
  const stray = killLeftovers(DIR);
  if (stray.length > 0) log('reaped', JSON.stringify(stray.map((r) => r.command.slice(0, 120))));
  process.exit(process.exitCode ?? 0);
}
