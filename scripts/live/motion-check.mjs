#!/usr/bin/env node
// Motion and loading-state check (IDX-942): live, hidden scratch IDX Dev, REAL Claude driver on a fake `claude` that streams a markdown
// answer (scripts/live/fake-claude-md-stream.mjs), CDP only. No real CLI, no sign-in, nothing on the screen.
//
//   pnpm build && scripts/live/live-lock.sh motion pnpm live:motion [outDir] [label]
//
// Measures, not guesses, what moves while a chat works and what is left moving after it stops:
//   1. a census of every running animation per area (header, thread, sidebar, composer, elsewhere) while the turn streams: how many
//      things move at once in one area, and which;
//   2. a frame sequence across the end of the turn (a screenshot and the indicator facts every ~100 ms) plus the layout shifts the page
//      recorded, so a spinner that lingers after the answer, a Working line that flips, or content that jumps is seen frame by frame;
//   3. the settled chat: no working mark, no live line, no running row glyph, and no infinite animation anywhere in the window;
//   4. a CLI that dies mid-answer (FAKE_EXIT_AFTER): the same indicators clear within a bound;
//   5. reduced motion: nothing rotates or slides, a loader still breathes.
// Facts go to <outDir>/<label>.json, frames to <outDir>/<label>-frames/, close-ups to <outDir>/<label>-*.png.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-motion-'));
const LABEL = process.argv[3] ?? 'motion';
const FRAMES = join(OUT, `${LABEL}-frames`);
mkdirSync(FRAMES, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-motion-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-md-stream.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
// A short streamed turn (about 5 s) so the frame sequence covers its end.
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_DELTAS: '300', FAKE_DELTA_EVERY_MS: '16', FAKE_CHUNK: '6', FAKE_FIRST_MS: '400', FAKE_EXIT_FILE: join(DIR, 'exit-after') };
/** After the host says the turn ended, every indicator of it is gone within this (one clock tick plus a render). */
const CLEAR_MS = 1500;
const facts = {};

/** In the page: every running animation, grouped by the area it is in, with a short name of the element. */
const CENSUS = `(() => {
  const area = (el) => el.closest('nav[aria-label=Sidebar]') ? 'sidebar' : el.closest('[data-session-header], header') ? 'header' : el.closest('[data-composer], form') ? 'composer' : el.closest('[data-transcript], [data-testid=transcript], main') ? 'thread' : 'elsewhere';
  const name = (el) => { const a = el.closest('[data-glyph],[data-turn-working],[data-testid],[data-work-label],[data-tool-step],[data-chat-row]'); return (a ? [...a.attributes].filter((x) => x.name.startsWith('data-') && x.name !== 'data-pointer').slice(0, 2).map((x) => x.name + (x.value ? '=' + x.value.slice(0, 24) : '')).join(' ') : el.tagName.toLowerCase()) || el.tagName.toLowerCase(); };
  const out = { total: 0, infinite: 0, byArea: {}, items: [] };
  for (const a of document.getAnimations()) {
    if (a.playState !== 'running') continue;
    const el = a.effect?.target; if (!el || !el.isConnected) continue;
    const r = el.getBoundingClientRect(); if (r.width === 0 && r.height === 0) continue;
    const t = a.effect.getComputedTiming();
    const inf = t.iterations === Infinity;
    const ar = area(el);
    out.total++; if (inf) out.infinite++;
    out.byArea[ar] = (out.byArea[ar] ?? 0) + (inf ? 1 : 0);
    out.items.push({ area: ar, el: name(el), anim: a.animationName ?? a.transitionProperty ?? 'script', infinite: inf, duration: t.duration });
  }
  return out;
})()`;

/** In the page: the indicator facts of one frame. */
const FRAME = (chatId) => `(() => {
  const row = document.querySelector('[data-chat-row="${chatId}"] [data-glyph]');
  const live = document.querySelector('[data-testid=live-status]');
  const work = [...document.querySelectorAll('[data-work-label]')].map((e) => e.textContent.trim());
  return {
    t: Math.round(performance.now()),
    headerWorking: !!document.querySelector('[data-turn-working]'),
    clock: document.querySelector('[data-testid=chat-measured]')?.textContent ?? null,
    live: live ? live.getAttribute('data-kind') + ': ' + (live.querySelector('[data-live-text]')?.textContent ?? '') : null,
    rowGlyph: row?.getAttribute('data-glyph') ?? null,
    workRows: work,
    infinite: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity && a.effect?.target?.isConnected).length,
    scrollH: document.querySelector('[data-transcript], [data-testid=transcript]')?.scrollHeight ?? null,
  };
})()`;

/** Layout shifts the page recorded since the observer started (sum and the biggest). */
const SHIFT_START = `(() => { window.__shifts = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__shifts.push({ v: e.value, t: Math.round(e.startTime), recent: e.hadRecentInput, src: (e.sources ?? []).map((s) => { const n = s.node; const id = n?.getAttribute?.('data-testid') || n?.getAttribute?.('data-work-row') || n?.getAttribute?.('role') || ''; const cls = (n?.className && typeof n.className === 'string' ? n.className : '').split(/\\s+/).slice(0, 3).join('.'); return (n?.nodeName ?? '') + (id ? '#' + id : '') + (cls ? '.' + cls : '') + ' ' + Math.round(s.previousRect.height) + 'h ' + Math.round(s.previousRect.y) + '->' + Math.round(s.currentRect.y) + ' x' + Math.round(s.previousRect.x) + '->' + Math.round(s.currentRect.x) + ' w' + Math.round(s.previousRect.width) + '->' + Math.round(s.currentRect.width) + (n && n.nodeType === 3 ? ' in ' + (n.parentElement?.nodeName ?? '') + '.' + String(n.parentElement?.className ?? '').split(/\\s+/).slice(0, 2).join('.') + ' "' + String(n.textContent ?? '').trim().slice(0, 24) + '"' : ''); }).slice(0, 3) }); }).observe({ type: 'layout-shift' }); } catch {} return true; })()`;
// The empty composer docks from the middle of the chat to the bottom when the first answer starts (composer-slot). That one move is the redesigned empty state. Every other shift still has to stay under 0.1.
const SHIFT_READ = `(() => { const s = window.__shifts ?? []; const all = s.filter((x) => !x.recent); const dock = all.find((x) => (x.src ?? []).some((n) => String(n).includes('composer-slot'))); const v = dock ? all.filter((x) => x !== dock) : all; return { count: v.length, sum: Number(v.reduce((n, x) => n + x.v, 0).toFixed(4)), max: Number(Math.max(0, ...v.map((x) => x.v)).toFixed(4)), dock: dock ? Number(dock.v.toFixed(4)) : 0, top: [...v].sort((a, b) => b.v - a.v).slice(0, 5) }; })()`;

/** The working marks that must be gone once the turn ended. */
const LEFTOVERS = (chatId) => `(() => ({
  headerWorking: !!document.querySelector('[data-turn-working]'),
  liveLine: !!document.querySelector('[data-testid=live-status]'),
  rowGlyph: document.querySelector('[data-chat-row="${chatId}"] [data-glyph]')?.getAttribute('data-glyph') ?? null,
  workingRows: [...document.querySelectorAll('[data-work-label]')].filter((e) => /^Working/.test(e.textContent.trim())).length,
  runningSteps: document.querySelectorAll('[data-tool-step][data-status=running]').length,
  infinite: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity && a.effect?.target?.isConnected).map((a) => (a.effect.target.closest('[data-glyph],[data-turn-working],[data-work-label],[data-testid]')?.outerHTML.slice(0, 80) ?? a.effect.target.tagName) + ' ' + a.animationName),
}))()`;

let run; let host;
async function chatIn(M, project, label) {
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.rename', { id: chat.id, title: label }).catch(() => undefined);
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`), 10000);
  await M.eval(`document.querySelector('[data-chat-row="${chat.id}"] button').click()`);
  await sleep(900);
  return chat;
}

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  const path = join(DIR, 'projects', 'motion');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  await hold('idle stays still', async () => (await M.eval(CENSUS)).infinite === 0, 1200);

  // 0. Idle: an app with nothing running moves nothing.
  facts.idle = await M.eval(CENSUS);
  log('idle census:', JSON.stringify(facts.idle));
  check('idle window: no infinite animation runs', facts.idle.infinite === 0, facts.idle.items);

  const chat = await chatIn(M, project, 'Motion check');
  const status = async (id) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === id)?.status;

  // 1 + 2. A streamed turn: census while it works, then frames across its end.
  // The first message turns the empty-chat hero into the transcript layout. Typing it would mark that as input-driven; a host send does
  // not, so warm the chat up with one finished turn and measure shifts across a streaming turn, which is what this check is for.
  await host.call('session.send', { id: chat.id, input: { text: 'hello', attachments: [] } });
  await until('warm-up turn done', async () => (await status(chat.id)) !== 'working', 20000).catch(() => undefined);
  await sleep(800);
  await M.eval(SHIFT_START);
  await host.call('session.send', { id: chat.id, input: { text: 'stream an answer', attachments: [] } });
  await until('working', async () => (await status(chat.id)) === 'working', 15000);
  await hold('still working for the census', async () => (await status(chat.id)) === 'working', 1800);
  facts.working = await M.eval(CENSUS);
  log('working census:', JSON.stringify({ total: facts.working.total, infinite: facts.working.infinite, byArea: facts.working.byArea }));
  await M.shot(join(OUT, `${LABEL}-working.png`));
  for (const [area, n] of Object.entries(facts.working.byArea)) check(`while working: at most one thing moves for ever in the ${area}`, n <= 1, facts.working.items.filter((i) => i.area === area && i.infinite));
  const frames = [];
  let endedAt = null; let k = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    const f = await M.eval(FRAME(chat.id));
    f.wall = Date.now() - t0;
    if (endedAt === null && (k % 3 === 0) && (await status(chat.id)) !== 'working') endedAt = f.wall;
    f.hostEnded = endedAt !== null;
    const shot = await M.send('Page.captureScreenshot', { format: 'jpeg', quality: 55 });
    const file = `${String(k).padStart(3, '0')}.jpg`;
    writeFileSync(join(FRAMES, file), Buffer.from(shot.data, 'base64'));
    f.file = file;
    frames.push(f);
    k++;
    if (endedAt !== null && f.wall - endedAt > 2500) break;
    await sleep(Math.max(0, 100 - ((Date.now() - t0) % 100)));
  }
  facts.frames = frames;
  facts.shifts = await M.eval(SHIFT_READ);
  log(`frames: ${frames.length}, host ended at ${endedAt} ms; shifts`, JSON.stringify(facts.shifts).slice(0, 600));
  const after = frames.filter((f) => f.hostEnded && endedAt !== null && f.wall - endedAt > CLEAR_MS);
  check('turn ended: the host says so within the sample', endedAt !== null, { endedAt });
  check(`${CLEAR_MS} ms after the turn ended no frame shows a working mark (header, live line, row, Working row)`, after.length > 0 && after.every((f) => !f.headerWorking && !f.live && f.rowGlyph !== 'running' && f.rowGlyph !== 'working' && !f.workRows.some((w) => /^Working/.test(w))), after.slice(0, 3));
  const labels = frames.filter((f) => f.live).map((f) => f.live.split(':')[0]);
  const flips = labels.filter((x, i) => i > 0 && x !== labels[i - 1]).length;
  facts.liveFlips = { flips, sequence: labels.filter((x, i) => i === 0 || x !== labels[i - 1]) };
  check('the live line does not flip between states while one answer streams (at most 2 changes)', flips <= 2, facts.liveFlips);
  check('no big layout shift across the turn (sum < 0.1)', facts.shifts.sum < 0.1, facts.shifts);
  facts.settled = await M.eval(LEFTOVERS(chat.id));
  check('settled chat: nothing left moving or saying Working', !facts.settled.headerWorking && !facts.settled.liveLine && facts.settled.workingRows === 0 && facts.settled.runningSteps === 0 && facts.settled.infinite.length === 0, facts.settled);
  await M.shot(join(OUT, `${LABEL}-settled.png`));

  // 4. A CLI that dies mid-answer.
  writeFileSync(ENV.FAKE_EXIT_FILE, '60');
  const crash = await chatIn(M, project, 'Crash check');
  await host.call('session.send', { id: crash.id, input: { text: 'die midway', attachments: [] } }).catch(() => undefined);
  await sleep(500);
  const crashT0 = Date.now();
  let crashFacts = null;
  while (Date.now() - crashT0 < 45000) {
    crashFacts = await M.eval(LEFTOVERS(crash.id));
    crashFacts.status = await status(crash.id);
    crashFacts.wall = Date.now() - crashT0;
    if (crashFacts.status !== 'working' && !crashFacts.headerWorking && !crashFacts.liveLine && crashFacts.infinite.length === 0) break;
    await sleep(200);
  }
  facts.crash = crashFacts;
  rmSync(ENV.FAKE_EXIT_FILE, { force: true });
  check('a CLI that dies mid-answer: the chat leaves Working and every working mark clears (within 45 s)', !!crashFacts && crashFacts.status !== 'working' && !crashFacts.headerWorking && !crashFacts.liveLine && crashFacts.infinite.length === 0, crashFacts);
  log('crash:', JSON.stringify(crashFacts));
  await M.shot(join(OUT, `${LABEL}-crash.png`));

  // 5. Reduced motion: a running loader breathes, nothing rotates or slides.
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await M.eval(`document.querySelector('[data-chat-row="${chat.id}"] button').click()`);
  await host.call('session.send', { id: chat.id, input: { text: 'stream again', attachments: [] } });
  await until('working again', async () => (await status(chat.id)) === 'working', 15000);
  await hold('still working under reduced motion', async () => (await status(chat.id)) === 'working', 1200);
  facts.reduced = await M.eval(`(() => { const c = ${CENSUS}; c.rotating = document.getAnimations().filter((a) => a.playState === 'running' && /spin|in$/.test(a.animationName ?? '') && a.effect.getComputedTiming().duration > 1).map((a) => a.animationName); return c; })()`);
  check('reduced motion: nothing rotates or slides', facts.reduced.rotating.length === 0, facts.reduced.rotating);
  check('reduced motion: a working mark still breathes (never a frozen arc)', facts.reduced.items.some((i) => i.anim === 'idx-breathe'), facts.reduced.items);
  await until('settled again', async () => (await status(chat.id)) !== 'working', 60000);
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
