#!/usr/bin/env node
// IDX-scroll: the transcript never moves the reader's scroll position on its own. Reproduces the "keeps jumping to the middle while an
// agent works" bug (5 Nov, installed 0.1.75) on a long chat (~600 messages with tool steps, tables, long outputs) and writes the measured
// scrollTop trace. Run after `pnpm build`, through scripts/live/live-lock.sh:
//
//   node scripts/live/transcript-scroll-check.mjs [outDir]
//
// Hidden scratch IDX Dev (fake `claude` that streams a markdown answer; scratch data dir and HOME, CDP only). Scenarios:
//   a. at the bottom while an answer streams: stays within a few px of the bottom the whole time;
//   b. scrolled up into the middle while an answer streams: same row, same pixel (anchor row shift under 2px), "Latest" shown;
//   c. at the top (scrollTop 0) while an answer streams: stays at 0;
//   d. the window loses focus, the agent keeps working, the window gets focus back: the view does not move, in the middle or at the bottom;
//   e. a fold opened/closed in the middle of the chat keeps its header where it was;
//   g. Find (cmd+F) open with a match far above, and the answer streams while the reader is at the bottom: the view stays at the bottom;
//   f. switch to another chat while it streams and back: back at the bottom, still pinned.
//   h. (IDX-1606) the reader comes down to the bottom while an answer streams, from 30 to 70 px above it: over 3 s scrollTop never changes
//      direction more than once without the content growing, and the viewport (the Latest band) never toggles more than once.
//      IDX_SCROLL_ONLY=h runs only this.
// Env IDX_SCROLL_LIB=<dir of another checkout's scripts/live> runs the same scenarios against another build (for before/after traces).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';

const LIVE = process.env.IDX_SCROLL_LIB ?? new URL('.', import.meta.url).pathname;
const { hold, hostRpc, launch, log, rendererFor, ROOT, sleep, until, watchUntilEnds, whileLive, openAllProjects, livePorts } = await import(pathToFileURL(join(LIVE, 'lib.mjs')).href);
const { seedMessy, typeText, pressNamed, press } = await import(pathToFileURL(join(LIVE, 'dogfood-lib.mjs')).href);

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-scrollcheck-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-scrollcheck-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const obs = {};
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(detail ?? '').slice(0, 200)); };
const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(LIVE, 'fake-claude-md-stream.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_DELTAS: '420', FAKE_DELTA_EVERY_MS: '16', FAKE_CHUNK: '6', FAKE_FIRST_MS: '300' };

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'scrollcheck' });
  host.close(); await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const mk = (id, title) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, title, now - 60000, now - 60000, now - 60000);
  mk('long', 'long messy session'); seedMessy(db, 'long', { turns: 60 });
  mk('other', 'other short chat'); seedMessy(db, 'other', { turns: 2 });
  db.close();

  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(900);
  const M = await rendererFor(PORTS, first.id);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  // IDX-1433: chats open through the window's store (nav.mjs); the project row has no Expand button now and a folded project draws no chat rows.
  const ids = { long: 'long', other: 'other' };
  const openChat = (re) => nav.chat(M, /other/.test(re) ? ids.other : ids.long, { projectId: proj.id });
  const inFront = (id) => M.eval(`(() => { const s = window.__idxTest.getState(); return (s.activeSessionByProject?.[s.activeProjectId ?? ''] ?? null) === ${JSON.stringify(id)}; })()`);
  await openChat('/long messy/i');
  await until('long chat', () => M.eval(`/Finished step/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await until('scroller', () => M.eval(`!!document.querySelector('[data-transcript-scroller]')`), 8000);
  const sc = `document.querySelector('[data-transcript-scroller]')`;
  const setTop = (js) => M.eval(`(() => { const s = ${sc}; s.scrollTop = ${js}; return s.scrollTop; })()`);
  const toBottom = () => setTop('s.scrollHeight');
  const metrics = () => M.eval(`(() => { const s = ${sc}; return { top: Math.round(s.scrollTop), height: s.scrollHeight, view: s.clientHeight, gap: Math.round(s.scrollHeight - s.scrollTop - s.clientHeight), pill: !!document.querySelector('button[aria-label="Jump to latest"]') }; })()`);

  // The recorder: every frame, scrollTop / scrollHeight and where the anchor row (first row crossing the top edge) sits in the viewport.
  const RECORD = `(() => { const s = ${sc}; const log = document.querySelector('[role=log]'); const top0 = s.getBoundingClientRect().top;
    const anchor = [...log.children].find((c) => c.getBoundingClientRect().height > 0 && c.getBoundingClientRect().bottom > top0 + 1);
    const t0 = performance.now(); const rec = { anchorText: (anchor?.innerText ?? '').slice(0, 40), samples: [], stop: false };
    const sample = () => { const a = anchor && anchor.isConnected ? Math.round(anchor.getBoundingClientRect().top - s.getBoundingClientRect().top) : null;
      rec.samples.push([Math.round(performance.now() - t0), Math.round(s.scrollTop), s.scrollHeight, Math.round(s.scrollHeight - s.scrollTop - s.clientHeight), a]);
      if (!rec.stop) requestAnimationFrame(step); };
    // Sampled just after the frame was painted (a timeout from inside the frame), when the app's own layout observers have run.
    const step = () => setTimeout(sample, 0);
    requestAnimationFrame(step); window.__rec = rec; })()`;
  const stopRec = (name) => M.eval(`(() => { const r = window.__rec; r.stop = true; return r; })()`).then((r) => {
    const sm = r.samples; const anchors = sm.map((x) => x[4]).filter((x) => x !== null);
    const sum = {
      frames: sm.length, scrollTopMin: Math.min(...sm.map((x) => x[1])), scrollTopMax: Math.max(...sm.map((x) => x[1])),
      heightGrew: sm.at(-1)[2] - sm[0][2], maxBottomGap: Math.max(...sm.map((x) => x[3])), endBottomGap: sm.at(-1)[3],
      anchorMoved: anchors.length ? Math.max(...anchors) - Math.min(...anchors) : null, anchorText: r.anchorText,
    };
    obs[name] = sum; writeFileSync(join(OUT, `trace-${name}.json`), JSON.stringify({ ...sum, samples: sm })); log(name, JSON.stringify(sum)); return sum;
  });
  const sendHost = (id, text) => host.call('session.send', { id, input: { text, attachments: [] } });
  const waitDone = async () => { await until('turn done', () => M.eval(`(() => { const s = ${sc}; const st = window.__idxTest?.getState?.().sessions?.long?.status; return /Done\\. The tests pass\\./.test(document.querySelector('[role=log]')?.innerText ?? '') && st !== 'working' && !/Working/.test(document.querySelector('main')?.innerText ?? ''); })()`).catch(() => false), 30000); await sleep(800); };
  const blur = () => M.eval(`(() => { window.dispatchEvent(new Event('blur')); })()`);
  const focus = () => M.eval(`(() => { window.dispatchEvent(new Event('focus')); })()`);
  const working = () => M.eval(`(() => {
    const st = window.__idxTest?.getState?.().sessions?.long?.status;
    if (st === 'working') return true;
    return /Working/.test(document.querySelector('main')?.innerText ?? '');
  })()`);
  const watchStream = (maxMs) => watchUntilEnds('answer still streaming', working, { startMs: 15000, minMs: 300, maxMs });

  // h. the reader arrives at the bottom of a running turn: nothing shakes
  for (const dist of [30, 44, 52, 60, 70]) {
    await toBottom(); await sleep(500);
    await M.eval(`(() => { const s = ${sc}; const t0 = performance.now(); const rec = { samples: [], stop: false };
      const sample = () => { rec.samples.push([Math.round(performance.now() - t0), s.scrollTop, s.scrollHeight, s.clientHeight]); if (!rec.stop) requestAnimationFrame(step); };
      const step = () => setTimeout(sample, 0); requestAnimationFrame(step); window.__rec = rec; })()`);
    await sendHost('long', `stream h ${dist}`);
    await until('streaming h', working, 15000);
    await sleep(500);
    await M.eval(`(() => { const s = ${sc}; s.scrollTop = s.scrollHeight - s.clientHeight - ${dist}; })()`);
    for (let k = 0; k < 6; k++) await sleep(500); // 3 s of samples
    const r = await M.eval(`(() => { const r = window.__rec; r.stop = true; return r.samples; })()`);
    const win = r.filter((x) => x[0] >= 700);
    let flips = 0; let lastDir = 0; let bandToggles = 0;
    for (let i = 1; i < win.length; i++) {
      const dTop = win[i][1] - win[i - 1][1]; const grew = win[i][2] > win[i - 1][2];
      if (win[i][3] !== win[i - 1][3]) bandToggles++;
      if (Math.abs(dTop) < 0.5 || grew) continue;
      const dir = Math.sign(dTop);
      if (lastDir !== 0 && dir !== lastDir) flips++;
      lastDir = dir;
    }
    obs[`h-${dist}`] = { frames: win.length, flips, bandToggles };
    check(`h. arriving ${dist}px above the bottom of a running turn: no up/down shake`, flips <= 1 && bandToggles <= 1, { frames: win.length, flips, bandToggles });
    await waitDone();
  }
  if (process.env.IDX_SCROLL_ONLY === 'h') {
    writeFileSync(join(OUT, 'scroll-check.json'), JSON.stringify({ obs, checks }, null, 2));
    const failedH = checks.filter((x) => !x.ok);
    console.log(`scroll-check: ${checks.length - failedH.length}/${checks.length} passed`);
    if (failedH.length) process.exitCode = 1;
    await run.close().catch(() => {}); run = undefined;
    process.exit(process.exitCode ?? 0);
  }

  // a. at the bottom while streaming
  await toBottom(); await sleep(500);
  await M.eval(RECORD);
  await sendHost('long', 'stream a');
  await watchStream(8000);
  const a = await stopRec('a-bottom');
  check('a. pinned to the bottom while an answer streams', a.maxBottomGap <= 150 && a.endBottomGap <= 4, a);
  await waitDone();

  // b. scrolled up into the middle while streaming
  await setTop('Math.round(s.scrollHeight / 2)'); await sleep(500);
  await M.eval(RECORD);
  await sendHost('long', 'stream b');
  await watchStream(8000);
  const b = await stopRec('b-middle');
  const bm = await metrics();
  check('b. the middle stays put while an answer streams', b.scrollTopMax - b.scrollTopMin <= 2 && (b.anchorMoved ?? 99) <= 2, b);
  check('b. "Jump to latest" is offered', bm.pill, bm);
  await waitDone();

  // c. at the top while streaming
  await setTop('0'); await sleep(700);
  const cStart = await metrics();
  await M.eval(RECORD);
  await sendHost('long', 'stream c');
  await watchStream(8000);
  const c = await stopRec('c-top');
  check('c. the top stays put while an answer streams', c.scrollTopMax <= 2 || (c.scrollTopMax - c.scrollTopMin <= 2 && (c.anchorMoved ?? 99) <= 2), { ...c, cStart });
  await waitDone();

  // d. focus away, agent works, focus back (middle and bottom)
  for (const where of ['middle', 'bottom']) {
    if (where === 'middle') await setTop('Math.round(s.scrollHeight / 2)'); else await toBottom();
    await sleep(600);
    await M.eval(RECORD);
    await blur(); await sleep(300);
    await sendHost('long', `stream d ${where}`);
    await watchStream(7000);
    await focus();
    const stillFocused = await whileLive('still streaming after focus', working, { minMs: 200, maxMs: 2500 });
    const d = await stopRec(`d-focus-${where}`);
    check(`d. focus away and back (${where}) does not move the view`, where === 'middle' ? (d.scrollTopMax - d.scrollTopMin <= 2 && (d.anchorMoved ?? 99) <= 2) : d.endBottomGap <= 4 && d.maxBottomGap <= 150, { stillFocused, ...d });
    await waitDone();
  }

  // g. Find open with a match far above, an answer streams while the reader is at the bottom: the view does not go back to the match
  await toBottom(); await sleep(400);
  await M.eval(`${'document.querySelector("[data-testid=composer-slot] textarea")'}.blur()`);
  await press(M, 'f', { mods: 4, code: 'KeyF', vk: 70 }); await sleep(500);
  await typeText(M, 'Finished'); await sleep(700);
  const findOpen = await M.eval(`!!document.querySelector('[role=search] input')`);
  await toBottom(); await sleep(600);
  await M.eval(RECORD);
  await sendHost('long', 'stream g');
  await watchStream(8000);
  const g = await stopRec('g-find-open');
  check('g. Find open: streaming content does not pull the view to the match', findOpen && g.endBottomGap <= 4 && g.maxBottomGap <= 150, { findOpen, ...g });
  await waitDone();
  await pressNamed(M, 'Escape'); await sleep(300);

  // e. a fold opened in the middle keeps its header where it was
  let e = { found: false };
  for (const frac of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2]) {
    await setTop(`Math.round(s.scrollHeight * ${frac})`); await sleep(500);
    e = await M.eval(`(() => { const s = ${sc}; const sr = s.getBoundingClientRect(); const b = [...document.querySelectorAll('[role=log] button[aria-expanded]')].find((x) => { const r = x.getBoundingClientRect(); return r.top > sr.top + 40 && r.bottom < sr.bottom - 40; });
    if (!b) return { found: false }; window.__foldBtn = b; const before = b.getBoundingClientRect().top; b.click(); return { found: true, before }; })()`);
    if (e.found) break;
  }
  await sleep(700);
  const e2 = await M.eval(`(() => { const b = window.__foldBtn; return b && b.isConnected ? { after: b.getBoundingClientRect().top } : { after: null }; })()`);
  check('e. a fold opens without moving its header', e.found && e2.after !== null && Math.abs(e2.after - e.before) <= 2, { ...e, ...e2 });

  // f. switch away while streaming and back
  await openChat('/long messy/i'); await sleep(600); await toBottom(); await sleep(400);
  await sendHost('long', 'stream f');
  await until('stream f', working, 15000);
  await openChat('/other short/i');
  await until('other chat', () => inFront(ids.other), 8000);
  await hold('stayed on the other chat', () => inFront(ids.other), 1500);
  await openChat('/long messy/i');
  await until('long chat back', () => inFront(ids.long), 8000);
  await M.eval(RECORD);
  const stillThere = await whileLive('still streaming after the switch', working, { minMs: 200, maxMs: 6000 });
  const f = await stopRec('f-switch-back');
  check('f. back from another chat mid-stream: at the bottom and following', f.endBottomGap <= 4, { stillThere, ...f });
  await waitDone();

  await M.shot(join(OUT, 'end.png')).catch(() => {});
  writeFileSync(join(OUT, 'scroll-check.json'), JSON.stringify({ obs, checks }, null, 2));
  const failed = checks.filter((x) => !x.ok);
  console.log(`scroll-check: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) { for (const x of failed) console.log('FAILED:', x.name); process.exitCode = 1; }
} catch (err) {
  console.error('FAILED', err);
  writeFileSync(join(OUT, 'scroll-check.json'), JSON.stringify({ obs, checks, error: String(err) }, null, 2));
  process.exitCode = 1;
} finally {
  if (run) await run.close().catch(() => {});
}
