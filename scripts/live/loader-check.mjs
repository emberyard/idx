#!/usr/bin/env node
// Loader check (IDX-651): live, hidden scratch IDX Dev, REAL Claude driver on a fake `claude` that streams markdown for a long turn
// (scripts/live/fake-claude-md-stream.mjs), CDP only. No real CLI, no sign-in, nothing on the screen.
//
//   pnpm build && scripts/live/live-lock.sh loaders pnpm live:loaders [outDir] [label]
//
// "Loaders look stuck" is measured, not guessed. While a chat streams, for every loader on screen (the chat header's working mark, the
// live status line's mark, the sidebar row of the working chat) it records, frame by frame (requestAnimationFrame):
//   - the CSS animation running on it (name, timing function, duration) and whether it is the SAME element and the SAME animation for
//     the whole window (a remount or a restart on every render reads as a stall),
//   - the rotation angle / opacity per frame: how many distinct positions it shows and the longest time it holds one position,
//   - the renderer's frame gaps and long tasks during the stream (main-thread jank).
// Then the same with prefers-reduced-motion: reduce. Facts go to <outDir>/<label>.json, close-up pictures to <outDir>/<label>-*.png.
// The bar: a mark that says "working" moves smoothly (no position held longer than MAX_HOLD_MS), is never restarted by a re-render,
// and with reduced motion still reads as alive (a slow opacity breath, never a frozen arc).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-loaders-'));
const LABEL = process.argv[3] ?? 'loaders';
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-loaders-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-md-stream.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
// A long streamed turn (about 30 s): 1800 deltas, one every 16 ms.
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_DELTAS: '1800', FAKE_DELTA_EVERY_MS: '16', FAKE_CHUNK: '6', FAKE_FIRST_MS: '300' };
/** A smooth loop at 60 Hz changes every frame; 120 ms (about 7 frames) is the longest hold that still reads as motion. */
const MAX_HOLD_MS = 120;
const SAMPLE_MS = 4000;
const facts = {};

/** Every loader on screen, by where it is: the element that animates. */
const SPOTS = {
  // The chat header no longer carries a working spinner. The live line is the one moving mark; the sidebar row's leading glyph is the list mark.
  header: ['[data-testid=live-status] [data-glyph=working] [data-loader-mark]', 'header[aria-label=Chat] [data-loader-mark]', '[data-testid=topbar-chat] [data-glyph=working] [data-loader-mark]'],
  liveLine: ['[data-testid=live-status] [data-loader-mark]', '[data-testid=live-status] [data-glyph=working] > span'],
  sidebarRow: ['[data-chat-row] [data-glyph=working] [data-loader-mark]', '[data-chat-row] [data-glyph=running] [data-loader-mark]'],
};
/** The loader mark when the build has one (IDX-651), else the element that animated before it. */
const FIND = `(pair) => document.querySelector(pair[0]) ?? document.querySelector(pair[1])`;

/** In the page: sample every spot each frame for `ms`; per-spot motion facts plus the frame gaps and long tasks. */
const PROBE = (ms) => `(async () => {
  const spots = ${JSON.stringify(SPOTS)};
  const per = {}; for (const k of Object.keys(spots)) per[k] = { seen: 0, ids: new Set(), starts: new Set(), values: [], anim: null };
  const gaps = []; const longTasks = [];
  let po; try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longTasks.push(Math.round(e.duration)); }); po.observe({ type: 'longtask' }); } catch {}
  const valueOf = (el) => {
    const cs = getComputedStyle(el);
    const m = cs.transform && cs.transform !== 'none' ? new DOMMatrix(cs.transform) : null;
    const deg = m ? Math.round(((Math.atan2(m.b, m.a) * 180) / Math.PI + 360) % 360) : 0;
    return deg + '|' + Number(cs.opacity).toFixed(2);
  };
  let n = 0;
  await new Promise((done) => {
    const t0 = performance.now(); let last = t0;
    const tick = (now) => {
      gaps.push(now - last); last = now;
      for (const [k, sel] of Object.entries(spots)) {
        const el = (${FIND})(sel); if (!el) continue;
        const p = per[k]; p.seen++;
        if (!el.__probeId) el.__probeId = ++n; p.ids.add(el.__probeId);
        const anims = el.getAnimations();
        for (const a of anims) p.starts.add(String(Math.round(a.startTime ?? -1)) + ':' + (a.animationName ?? a.id));
        if (!p.anim && anims[0]) { const a = anims[0]; const t = a.effect.getComputedTiming(); p.anim = { name: a.animationName ?? null, easing: getComputedStyle(el).animationTimingFunction, duration: t.duration, iterations: t.iterations, playState: a.playState }; }
        p.values.push([now, valueOf(el)]);
      }
      if (now - t0 < ${ms}) requestAnimationFrame(tick); else done();
    };
    requestAnimationFrame(tick);
  });
  po?.disconnect();
  const out = {};
  for (const [k, p] of Object.entries(per)) {
    if (!p.seen) { out[k] = null; continue; }
    let hold = 0; let start = p.values[0][0]; let prev = p.values[0][1];
    for (const [t, v] of p.values) { if (v !== prev) { hold = Math.max(hold, t - start); start = t; prev = v; } }
    hold = Math.max(hold, p.values[p.values.length - 1][0] - start);
    out[k] = { frames: p.seen, elements: p.ids.size, animationStarts: p.starts.size, distinct: new Set(p.values.map((x) => x[1])).size, longestHoldMs: Math.round(hold), anim: p.anim };
  }
  gaps.shift();
  const sorted = [...gaps].sort((a, b) => a - b);
  return { spots: out, frames: { count: gaps.length, p50: Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0), p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0), max: Math.round(sorted[sorted.length - 1] ?? 0), over50: gaps.filter((g) => g > 50).length }, longTasks };
})()`;

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  const path = join(DIR, 'projects', 'loaders');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const hostStatus = async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.status;
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`), 10000);
  await M.eval(`document.querySelector('[data-chat-row="${chat.id}"] button').click()`);
  await sleep(900);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);

  await host.call('session.send', { id: chat.id, input: { text: 'stream a long answer', attachments: [] } });
  await until('working', async () => (await hostStatus()) === 'working', 15000);
  await until('a working mark is on screen', () => M.eval(`document.querySelector('[data-chat-row] [data-glyph=working] [data-loader-mark], [data-chat-row] [data-glyph=running] [data-loader-mark], [data-testid=live-status] [data-loader-mark]') ? true : null`), 8000);
  facts.inventory = await M.eval(`(() => [...document.querySelectorAll('[data-turn-tag], [data-glyph], [data-turn-working], [data-loader], [role=progressbar], [aria-busy=true], [role=status]')].map((e) => ({ tag: e.tagName, attrs: [...e.attributes].map((a) => a.name + '=' + a.value.slice(0, 40)).join(' '), anims: e.querySelector('*') ? [...e.querySelectorAll('*')].flatMap((c) => c.getAnimations().map((a) => a.animationName)) : e.getAnimations().map((a) => a.animationName) })))()`);
  log('inventory:', JSON.stringify(facts.inventory).slice(0, 1200));
  await until('header loader on screen', () => M.eval(`!!(${FIND})(${JSON.stringify(SPOTS.header)})`), 10000);

  /** Close-ups at 2x: the chat header, the live line and the sidebar row of the working chat, plus the window. */
  const closeUps = async (tag) => {
    for (const [name, sel, cap] of [['header', '[data-turn-working]', 520], ['live', '[data-testid=live-status]', 460], ['row', `[data-chat-row="${chat.id}"]`, 320]]) {
      const box = await M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); const pad = ${name === 'header' ? 60 : 8}; const x = Math.max(0, r.x - pad); return { x, y: Math.max(0, r.y - 10), w: Math.min(${cap}, r.width + pad * 2, innerWidth - x), h: r.height + 20 }; })()`);
      if (!box) continue;
      const shot = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 2 } });
      writeFileSync(join(OUT, `${LABEL}-${tag}-${name}.png`), Buffer.from(shot.data, 'base64'));
    }
    await M.shot(join(OUT, `${LABEL}-${tag}-window.png`));
  };

  facts.motion = await M.eval(PROBE(SAMPLE_MS));
  log('motion:', JSON.stringify(facts.motion));
  await closeUps('motion');
  const h = facts.motion.spots.header;
  check('header loader is on screen while the chat works', !!h, h);
  check('header loader: one element, one animation for the whole sample (no remount or restart per render)', !!h && h.elements === 1 && h.animationStarts <= 1, h && { elements: h.elements, starts: h.animationStarts });
  check(`header loader moves smoothly: no position held longer than ${MAX_HOLD_MS} ms`, !!h && h.longestHoldMs <= MAX_HOLD_MS && h.distinct >= 20, h && { hold: h.longestHoldMs, distinct: h.distinct, anim: h.anim });
  const l = facts.motion.spots.liveLine;
  if (l) check(`live line loader moves smoothly (hold <= ${MAX_HOLD_MS} ms, one element)`, l.longestHoldMs <= MAX_HOLD_MS && l.elements === 1, l);
  // A sidebar row of a working chat: lists stay calm (ticket 630), so it may be still, but then it must not be the shape of a spinner
  // (an open ring that does not turn is what reads as "stuck").
  const rowShape = await M.eval(`(() => { const g = document.querySelector('[data-chat-row="${chat.id}"] [data-glyph]'); if (!g) return null; const s = g.querySelector('span'); const cs = s ? getComputedStyle(s) : null; const clear = (c) => c === 'transparent' || /,\\s*0\\)$/.test(c); return { glyph: g.getAttribute('data-glyph'), openRing: !!cs && clear(cs.borderTopColor) && !clear(cs.borderRightColor) }; })()`);
  log('DBGROW', JSON.stringify(await M.eval(`[...document.querySelectorAll('[data-chat-row="${chat.id}"] [data-glyph],[data-chat-row="${chat.id}"] [data-loader-mark],[data-chat-row="${chat.id}"] [data-row-leading]')].map((e) => e.outerHTML.slice(0, 260))`)));
  const r = facts.motion.spots.sidebarRow;
  facts.sidebarRow = { motion: r, shape: rowShape };
  check('sidebar row of a working chat: moves smoothly, or is not a still open ring (a spinner that does not turn)', !rowShape?.openRing || (!!r && r.longestHoldMs <= MAX_HOLD_MS), facts.sidebarRow);
  // Ticket 630: a list row's working mark is the one leading glyph, held still. It must be that glyph, not a second spinner.
  check('sidebar row of a working chat shows the one leading working glyph', rowShape?.glyph === 'working' || rowShape?.glyph === 'running', rowShape);
  check('frames during the stream: p95 gap <= 34 ms (no main-thread jank stalling the loaders)', facts.motion.frames.p95 <= 34, facts.motion.frames);

  // Reduced motion: still alive, never a frozen arc.
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(600);
  facts.reduced = await M.eval(PROBE(SAMPLE_MS));
  log('reduced:', JSON.stringify(facts.reduced));
  await closeUps('reduced');
  const hr = facts.reduced.spots.header;
  check('reduced motion: the header loader still changes (a slow breath), not a frozen frame', !!hr && hr.distinct >= 5, hr);
  check('reduced motion: the header loader does not rotate', !!hr && !/spin/.test(hr.anim?.name ?? ''), hr?.anim);
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await until('settled', async () => (await hostStatus()) !== 'working', 90000);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, `${LABEL}.json`), JSON.stringify({ facts, checks: list }, null, 2));
const passed = list.filter((x) => x.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(process.exitCode || (passed === list.length && list.length > 0 ? 0 : 1));
