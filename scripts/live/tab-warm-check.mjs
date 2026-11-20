#!/usr/bin/env node
// Ticket 803: hover warms a project tab. Hidden scratch window. Times use the same capture-to-DOM timer as
// scripts/live/send-latency-check.mjs (performance.now inside the page; a hidden window does not paint on a schedule,
// so this is the first moment the chat text is in the DOM).
//
//   IDX_LIVE_SLOTS=1 pnpm live:tabwarm
//
// Cold: click a tab that was never hovered. Warmed: hover the middle tab (it and its two neighbours load), then click.
// A pass-over (pointer leaves before the wait) must not load. Nothing is opened and no agent is started.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, log, openAllProjects, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-tabwarm-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-tabwarm-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;

const NAMES = ['alpha', 'bravo', 'charlie', 'delta'];
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mark = (name) => `warm-paint-${name}`;

async function seed() {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of NAMES) {
    const path = join(DIR, 'projects', n);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'README.md'), '# hi\n');
    ids.push((await host.call('project.create', { path })).id);
  }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  ids.forEach((id, i) => {
    const sessionId = sid(i + 1);
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview)
      VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?, 0, NULL, NULL)`).run(sessionId, id, NAMES[i], now, now, now);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(
      `m-${i}`, sessionId, 'user', JSON.stringify([{ type: 'text', text: mark(NAMES[i]) }]), now,
    );
  });
  db.close();
  return Object.fromEntries(NAMES.map((n, i) => [n, ids[i]]));
}

const arm = (M, cond) => M.eval(`(() => {
  const L = window.__lat = { t0: null, t1: null };
  const cond = () => { try { return !!(${cond}); } catch { return false; } };
  const start = () => { if (L.t0 === null) L.t0 = performance.now(); };
  window.addEventListener('click', start, { capture: true, once: true });
  const hit = () => { if (L.t0 !== null && L.t1 === null && cond()) { L.t1 = performance.now(); L.stop(); } };
  const obs = new MutationObserver(hit);
  obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  const poll = setInterval(hit, 25);
  L.stop = () => { obs.disconnect(); clearInterval(poll); };
  return true;
})()`);

const readMs = async (M, what) => {
  try {
    return (await until(what, () => M.eval(`window.__lat && window.__lat.t1 !== null ? { ms: Math.round(window.__lat.t1 - window.__lat.t0) } : null`), 15000, 20)).ms;
  } catch { await M.eval('window.__lat?.stop?.()').catch(() => null); return null; }
};

const boxOf = (C, id) => C.eval(`(() => { const e = document.querySelector('[data-strip-tab="${id}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
const move = (C, p) => C.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
const pageReady = (C, sessionId) => C.eval(`window.__idxTest.getState().messagesLoad[${JSON.stringify(sessionId)}]?.status === 'ready'`);

try {
  const ids = await seed();
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await C.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); localStorage.setItem('idx.prefs', JSON.stringify({ ...p, observerOff: ['stuck', 'failing', 'over', 'waiting'] })); location.reload(); })()`);
  await until('app after reload', () => C.eval(`!!window.__idxTest`), 30000);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await openAllProjects(C);
  // IDX-1146: the header strip shows only while the sidebar is hidden.
  await C.eval(`window.__idxTest.setState({ sidebarOpen: false }); true`);
  await until('four tabs', () => C.eval(`document.querySelectorAll('[role=tablist][aria-label=Projects] [role=tab]').length >= 4`), 10000);
  const sessions = Object.fromEntries(NAMES.map((n, i) => [ids[n], sid(i + 1)]));
  await C.eval(`window.__idxTest.setState({ activeSessionByProject: ${JSON.stringify(sessions)} })`);
  await sleep(300);

  const coldId = ids.delta;
  const coldSid = sessions[coldId];
  check('cold tab has no page yet', await pageReady(C, coldSid) === false, await pageReady(C, coldSid));

  const away = { x: 8, y: 8 };
  const deltaBox = await boxOf(C, coldId);
  await move(C, deltaBox);
  await sleep(40);
  await move(C, away);
  check('a pass-over does not load the chat', await hold('cold stays unloaded', async () => (await pageReady(C, coldSid)) === false, 400));

  const paint = (name) => `[...document.querySelectorAll('[data-transcript-scroller]')].some((n) => n.innerText.includes(${JSON.stringify(mark(name))}))`;
  await arm(C, paint('delta'));
  const coldClicked = await C.eval(`(() => { const e = document.querySelector('[data-strip-tab="${coldId}"]'); e?.click(); return !!e; })()`);
  const coldMs = await readMs(C, 'cold paint');
  log('time', 'cold', coldMs === null ? 'never' : `${coldMs} ms`);
  check('cold click paints the chat', coldClicked && coldMs !== null && await C.eval(paint('delta')), { coldMs });

  await C.eval(`document.querySelector('[data-strip-tab="${ids.alpha}"]')?.click()`);
  await until('back on first', () => C.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(ids.alpha)}`), 8000);

  const bravoSid = sessions[ids.bravo];
  const charlieSid = sessions[ids.charlie];
  check('middle tab is still cold before the hover', (await pageReady(C, bravoSid)) === false && (await pageReady(C, charlieSid)) === false);
  await move(C, await boxOf(C, ids.bravo));
  const warmed = await until('hover warmed', async () => (await pageReady(C, bravoSid)) && (await pageReady(C, charlieSid)) ? true : null, 8000).catch(() => null);
  check('hover loads the tab and the neighbour that was not in front', warmed === true, { bravo: await pageReady(C, bravoSid), charlie: await pageReady(C, charlieSid) });

  await arm(C, paint('bravo'));
  await C.eval(`document.querySelector('[data-strip-tab="${ids.bravo}"]')?.click()`);
  const warmMs = await readMs(C, 'warm paint');
  log('time', 'warm', warmMs === null ? 'never' : `${warmMs} ms`);
  check('warmed click paints the chat', warmMs !== null && await C.eval(paint('bravo')), { warmMs, coldMs });
  writeFileSync(join(OUT, 'times.json'), JSON.stringify({ coldMs, warmMs, out: OUT }, null, 2));
  log('times', JSON.stringify({ coldMs, warmMs }));
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 700));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
