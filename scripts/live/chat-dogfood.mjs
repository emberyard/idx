#!/usr/bin/env node
// Chat view vs the Claude Code CLI: dogfood on messy data, capture at 3 window sizes, probe CLI muscle-memory features, measure feel.
//   node scripts/live/chat-dogfood.mjs [outDir]      (after `pnpm build`; run through scripts/live/live-lock.sh)
// Hidden scratch IDX Dev, fake driver, scratch data and HOME, CDP only. Prints one JSON object of observations and exits 0.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, sleep, until, openAllProjects, livePorts } from './lib.mjs';
import { pressNamed, press, seedMessy, seedPairs, typeText } from './dogfood-lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-dogfood-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-dogfood-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const obs = {};
const note = (k, v) => { obs[k] = v; log(k, JSON.stringify(v).slice(0, 200)); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGNgYGD4z8DAwMAAAAD/AwEAkZ6m0wAAAABJRU5ErkJggg==', 'base64');

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'dogfood' });
  host.close(); await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, ago) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, title, now - ago, now - ago, now - ago);
  mkdirSync(join(DIR, 'data', 'screenshots'), { recursive: true });
  const shot = join(DIR, 'data', 'screenshots', 'cc542bfe-d9cd-40cc-b1f7-47e6756211e3.png'); writeFileSync(shot, PNG);
  sess('long', 'long messy session', 60_000);
  seedMessy(db, 'long', { turns: 60, imagePath: shot });
  sess('big', 'five hundred messages', 120_000);
  seedPairs(db, 'big', 250);
  sess('other', 'older chat about the parser', 300_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('o1', 'other', 'user', JSON.stringify([{ type: 'text', text: 'what did we decide about the parser in the other chat' }]), now - 290_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('o2', 'other', 'assistant', JSON.stringify([{ type: 'text', text: 'We kept the hand written one.' }]), now - 289_000);
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const size = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
  await size(1440, 960);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(500);
  const openChat = async (re) => {
    await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => ${re}.test(b.innerText))?.click()`);
    await until('that chat', () => M.eval(`[...document.querySelectorAll('[data-chat-row] button')].some((b) => ${re}.test(b.innerText) && b.getAttribute('aria-current') === 'true')`), 8000);
  };
  const theme = (t) => M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  const dpr = (d) => M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: d, mobile: false });
  const scrollerJs = `document.querySelector('[data-transcript-scroller]')`;
  const toBottom = () => M.eval(`(() => { const s = ${scrollerJs}; s.scrollTop = s.scrollHeight; })()`);
  const toTop = (y) => M.eval(`(() => { const s = ${scrollerJs}; s.scrollTop = ${y}; })()`);
  const box = `document.querySelector('[data-testid=composer-slot] textarea')`;
  const setBox = (v) => M.eval(`(() => { const t = ${box}; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(v)}); t.dispatchEvent(new Event('input', { bubbles: true })); t.setSelectionRange(${v.length}, ${v.length}); })()`);
  const focusBox = () => M.eval(`${box}.focus()`);

  // ---------- A. captures ----------
  await openChat('/long messy/i');
  await until('long chat', () => M.eval(`/Finished step/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  note('long.rows', await M.eval(`document.querySelector('[role=log]').children.length`));
  for (const [w, h, d] of [[2560, 1440, 2], [1280, 800, 1], [900, 600, 1]]) {
    await size(w, h); await dpr(d); await sleep(500);
    for (const t of ['dark', 'light']) {
      await theme(t); await sleep(200);
      await toBottom(); await sleep(300); await M.shot(join(OUT, `long-bottom-${w}x${h}-${t}.png`));
      await toTop(2500); await sleep(300); await M.shot(join(OUT, `long-mid-${w}x${h}-${t}.png`));
    }
    await dpr(1);
  }
  await theme('dark'); await size(1440, 960);


  // ---------- A2. expanded tool work (⌥⌘E) at 2560x1440@2x: a failed 400-line command, a big edit, a sub-agent, a to-do ----------
  await size(2560, 1440); await dpr(2); await sleep(500);
  await press(M, 'e', { mods: 5 }); await sleep(900);
  for (const [name, re] of [['failed-run', 'step 60: run the tests'], ['edit', 'step 56: add a flag'], ['agent', 'step 58: check the build'], ['todo', 'step 59: ship it']]) {
    await M.eval(`(() => { const p = [...document.querySelectorAll('[role=log] p')].find((e) => /${re}/.test(e.innerText)); p?.scrollIntoView({ block: 'start' }); })()`);
    await sleep(400); await M.shot(join(OUT, `expanded-${name}-2560x1440.png`));
  }
  note('expanded.rows', await M.eval(`document.querySelector('[role=log]').children.length`));
  await dpr(1); await size(1440, 960);

  // ---------- B. parity probes ----------
  await openChat('/long messy/i');
  await toBottom();
  await focusBox();
  await pressNamed(M, 'ArrowUp'); await sleep(150);
  note('probe.upInSameChat', await M.eval(`${box}.value.slice(0, 40)`));
  await setBox('');
  await press(M, 't', { mods: 4, text: undefined }); await sleep(900);
  await focusBox(); await pressNamed(M, 'ArrowUp'); await sleep(200);
  note('probe.upInNewChat', await M.eval(`${box}?.value ?? null`));
  const modeLabel = () => M.eval(`[...document.querySelectorAll('[data-picker=mode]')].map((b) => b.getAttribute('aria-label') || b.innerText).join('|')`);
  const m0 = await modeLabel(); await press(M, 'Tab', { mods: 8, vk: 9 }); await sleep(300);
  note('probe.shiftTab', { before: m0, after: await modeLabel() });
  await press(M, 'r', { mods: 2 }); await sleep(300);
  note('probe.ctrlR', await M.eval(`!!document.querySelector('[role=dialog],[role=listbox]')`));
  await typeText(M, '!ls'); await sleep(100);
  note('probe.bangMode', await M.eval(`({ value: ${box}.value, placeholder: ${box}.placeholder, bangUi: !!document.querySelector('[data-bash-mode],[data-shell-mode]') })`));
  await pressNamed(M, 'Escape'); await pressNamed(M, 'Escape'); await sleep(200);
  note('probe.escEscClears', await M.eval(`${box}.value`));
  await setBox('hello'); await press(M, 'c', { mods: 2 }); await sleep(150);
  note('probe.ctrlCClears', await M.eval(`${box}.value`));
  await setBox('one two three'); await press(M, 'u', { mods: 2 }); await sleep(100);
  note('probe.ctrlU', await M.eval(`${box}.value`));
  await setBox('one two three'); await press(M, 'w', { mods: 2 }); await sleep(100);
  note('probe.ctrlW', await M.eval(`${box}.value`));
  await setBox('');
  await typeText(M, '/'); await sleep(500);
  note('probe.slashMenu', await M.eval(`[...document.querySelectorAll('[role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').slice(0, 60))`));
  await M.shot(join(OUT, 'newchat-slash.png'));
  await setBox('');


  // ---------- B2. walk your own prompts (⌃⌘↑ / ⌃⌘↓) ----------
  await openChat('/long messy/i'); await toBottom(); await sleep(300);
  const topPrompt = () => M.eval(`(() => { const s = ${scrollerJs}; const base = s.getBoundingClientRect().top; const r = [...s.querySelectorAll('[data-user-row]')].map((e) => ({ t: Math.round(e.getBoundingClientRect().top - base), x: e.innerText.slice(0, 24) })).filter((e) => e.t > -5)[0]; return r ?? null; })()`);
  await press(M, 'ArrowUp', { mods: 6, vk: 38 }); await sleep(250);
  const p1 = await topPrompt();
  await press(M, 'ArrowUp', { mods: 6, vk: 38 }); await sleep(250);
  const p2 = await topPrompt();
  await press(M, 'ArrowDown', { mods: 6, vk: 40 }); await sleep(250);
  const p3 = await topPrompt();
  note('probe.promptJump', { prev1: p1, prev2: p2, nextBack: p3, atTopEdge: [p1, p2, p3].every((p) => p && p.t >= 20 && p.t <= 28) });

  // ---------- C. glitch probes in the long chat ----------
  await openChat('/long messy/i');
  await toBottom(); await sleep(300);
  const state = () => M.eval(`(() => { const s = ${scrollerJs}; const b = ${box}; return { top: Math.round(s.scrollTop), h: s.scrollHeight, ch: s.clientHeight, bottomGap: Math.round(s.scrollHeight - s.scrollTop - s.clientHeight), boxH: Math.round(b.getBoundingClientRect().height), active: document.activeElement === b }; })()`);
  note('glitch.atBottom', await state());
  await focusBox();
  for (let i = 0; i < 14; i++) { await typeText(M, `line ${i}`); await press(M, 'Enter', { mods: 8, vk: 13, text: '\r' }); }
  await sleep(300);
  note('glitch.after14Lines', await state());
  await setBox('');
  await sleep(300);
  note('glitch.afterClear', await state());
  await toBottom();
  await M.eval(`(() => { const p = [...document.querySelectorAll('[role=log] p')].at(-1); const r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); window.__selText = getSelection().toString(); })()`);
  await host.call('session.send', { id: 'long', input: { text: 'selection probe', attachments: [] } });
  await until('selection probe landed', () => M.eval(`/selection probe/.test(document.querySelector('[role=log]')?.innerText ?? '')`), 8000);
  note('glitch.selectionKept', await M.eval(`({ before: window.__selText.slice(0, 30), after: getSelection().toString().slice(0, 30) })`));
  note('glitch.afterSend', await state());
  await toTop(1500); await sleep(300);
  const before = await state();
  await host.call('session.send', { id: 'long', input: { text: 'arrives while reading', attachments: [] } });
  await until('arrival painted', () => M.eval(`/arrives while reading/.test(document.querySelector('[role=log]')?.innerText ?? '')`), 8000);
  const after = await state();
  note('glitch.scrolledUpArrival', { before: before.top, after: after.top, main: await M.eval(`/Latest|New message|Jump/i.test(document.querySelector('main')?.innerText ?? '')`) });
  await focusBox(); await typeText(M, 'send from up'); await pressNamed(M, 'Enter');
  await until('send from up painted', () => M.eval(`/send from up/.test(document.querySelector('[role=log]')?.innerText ?? '')`), 8000);
  note('glitch.sendWhileScrolledUp', await state());

  // ---------- D. perf at 500 messages ----------
  await openChat('/five hundred/i');
  await until('big chat', () => M.eval(`/Answer 250/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  note('perf.big.rowsMounted', await M.eval(`document.querySelector('[role=log]').children.length`));
  await focusBox();
  await M.eval(`(() => { window.__lat = []; let t0 = 0; addEventListener('keydown', (e) => { t0 = e.timeStamp; }, true);
    addEventListener('input', () => { const k = t0; requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - k); ch.port2.postMessage(0); }); }, true); })()`);
  for (const ch of 'the quick brown fox jumps over the lazy dog again and again') { await press(M, ch, { text: ch }); await sleep(35); }
  await sleep(300);
  const lat = (await M.eval('window.__lat')).sort((a, b) => a - b);
  note('perf.big.typingMs', { n: lat.length, median: +lat[Math.floor(lat.length / 2)]?.toFixed(1), p95: +lat[Math.floor(lat.length * 0.95)]?.toFixed(1), max: +lat.at(-1)?.toFixed(1) });
  await setBox('');
  await toBottom(); await sleep(300);
  const fps = await M.eval(`(async () => { const s = ${scrollerJs}; let frames = 0; let dropped = 0; let last = performance.now(); let maxGap = 0; const t0 = last; const start = s.scrollTop;
    await new Promise((res) => { const step = (t) => { const gap = t - last; last = t; frames++; if (gap > 25) dropped++; maxGap = Math.max(maxGap, gap); const el = (t - t0) / 1000; s.scrollTop = Math.max(0, start - el * 3000); if (el < 3 && s.scrollTop > 0) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); });
    return { frames, dropped, maxGap: +maxGap.toFixed(1), seconds: +((performance.now() - t0) / 1000).toFixed(2) }; })()`);
  note('perf.big.scrollUp3000pxs', fps);
  await M.send('Performance.enable');
  note('perf.big.heapMB_nodes', await M.send('Performance.getMetrics').then((r) => Object.fromEntries(r.metrics.filter((m) => /JSHeapUsedSize|^Nodes$/.test(m.name)).map((m) => [m.name, m.name === 'Nodes' ? m.value : Math.round(m.value / 1e6)]))));
  await M.shot(join(OUT, 'big-chat.png'));

  writeFileSync(join(OUT, 'dogfood.json'), JSON.stringify(obs, null, 2));
  console.log('OBS ' + JSON.stringify(obs));
} catch (err) {
  console.error('FAILED', err);
  writeFileSync(join(OUT, 'dogfood.json'), JSON.stringify(obs, null, 2));
  process.exitCode = 1;
} finally {
  if (run) await run.close().catch(() => {});
}
