#!/usr/bin/env node
// Ticket 1572: first open of a chat in a window. Times "click" (openChat) to (a) first transcript row painted and
// (b) transcript settled (no DOM change for 300 ms), for chats of 60, 500 and 5000 messages, cold (never opened in this
// window) and warm (second open); also rows mounted, DOM nodes and longest task.
//   pnpm build && scripts/live/live-lock.sh firstopen pnpm live:firstopen [outDir]
// Hidden scratch IDX Dev, fake driver, scratch data and HOME, CDP only. Prints one JSON line (`FIRSTOPEN {...}`), exits 0.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, sleep, until, openAllProjects, livePorts } from './lib.mjs';
import { seedMessy, seedPairs } from './dogfood-lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-firstopen-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-firstopen-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
// id, title, how it is seeded. messy turns hold about 10 rows each (tools, thinking, results), so 500 turns is about 5,000 rows.
const CHATS = [
  { id: 'c0', title: 'neutral', pairs: 2, n: 4, neutral: true },
  { id: 'c60', title: 'sixty messages', pairs: 30, n: 60 },
  { id: 'c500', title: 'five hundred messages', pairs: 250, n: 500 },
  { id: 'c5000', title: 'five thousand messages', pairs: 2500, n: 5000 },
  { id: 'm5000', title: 'five thousand messages with tools', turns: 500, n: 'about 5000 with tool rows' },
];

let run;
const result = { chats: {} };
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'firstopen' });
  host.close(); await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  CHATS.forEach((c, i) => {
    const ago = 60_000 + i * 1000;
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
      VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(c.id, proj.id, c.title, now - ago, now - ago, now - ago);
    if (c.turns) { db.exec('BEGIN'); seedMessy(db, c.id, { turns: c.turns }); db.exec('COMMIT'); } else seedPairs(db, c.id, c.pairs);
    result.chats[c.id] = { seeded: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE session_id = ?').get(c.id).n };
  });
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(900);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sessions in store', () => M.eval(`!!window.__idxTest?.getState().sessions?.c60`), 20000);

  const measure = (id) => M.eval(`(async () => {
    const t = window.__idxTest; const pid = ${JSON.stringify(proj.id)};
    const t0 = performance.now(); let firstPaint = null; let lastChange = t0; let armed = false; let mounted = 0; let longest = 0;
    const logEl = () => document.querySelector('[role=log]');
    const mo = new MutationObserver(() => {
      lastChange = performance.now();
      const l = logEl();
      if (firstPaint === null && !armed && l && l.children.length > 0 && l.innerText.trim().length > 0) { armed = true; requestAnimationFrame(() => requestAnimationFrame(() => { firstPaint = performance.now() - t0; })); }
    });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longest = Math.max(longest, e.duration); });
    try { po.observe({ entryTypes: ['longtask'] }); } catch {}
    void t.actions.openChat(pid, ${JSON.stringify(id)});
    await new Promise((res) => { const iv = setInterval(() => { if (firstPaint !== null && performance.now() - lastChange > 300) { clearInterval(iv); res(); } }, 40); setTimeout(() => { clearInterval(iv); res(); }, 30000); });
    mo.disconnect(); po.disconnect();
    const l = logEl();
    return { firstRowMs: firstPaint === null ? null : +firstPaint.toFixed(1), settledMs: +(lastChange - t0).toFixed(1), rowsMounted: l ? l.children.length : 0, domNodes: document.getElementsByTagName('*').length, longestTaskMs: +longest.toFixed(1),
      storeRows: t.getState().messages[${JSON.stringify(id)}]?.length ?? 0 };
  })()`);

  // A neutral chat to leave from, so every measured open is a switch (not the first view of the window).
  for (const c of CHATS.filter((x) => !x.neutral)) {
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(proj.id)}, 'c0')`); await sleep(1200);
    const cold = await measure(c.id);
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(proj.id)}, 'c0')`); await sleep(1200);
    const warm = await measure(c.id);
    result.chats[c.id] = { ...result.chats[c.id], n: c.n, cold, warm };
    log(c.id, JSON.stringify({ cold: cold && [cold.firstRowMs, cold.settledMs], warm: [warm.firstRowMs, warm.settledMs] }));
  }
  host.close();
  writeFileSync(join(OUT, 'first-open.json'), JSON.stringify(result, null, 2));
  console.log('FIRSTOPEN ' + JSON.stringify(result));
} catch (err) {
  console.error('FAILED', err);
  writeFileSync(join(OUT, 'first-open.json'), JSON.stringify(result, null, 2));
  process.exitCode = 1;
} finally {
  if (run) await run.close().catch(() => {});
}
