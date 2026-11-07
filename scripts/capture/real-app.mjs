#!/usr/bin/env node
// Real-window captures for review. Hidden scratch IDX Dev, fake driver, isolated data dir.
// Never the installed app, never a real conversation directory.
//
//   node scripts/capture/real-app.mjs [outDir]
//
// Requires `pnpm build` first. Saves full-window PNGs (sidebar + the page), dark then light, at 1440x900 and 3840x2160.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, log, rendererFor, sleep, until } from '../live/lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-capture-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-1045-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
let run;

const MIN = 60_000;
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function seed() {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const project = join(DIR, 'projects', 'idx');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'README.md'), '# IDX\n');
  const pid = (await host.call('project.create', { path: project, name: 'IDX' })).id;
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const ins = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, model, created_at, updated_at, last_event_at, last_activity_at, pinned, preview, labels)
    VALUES (?, ?, 'personal', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`);
  const rows = [
    [u(1), 'claude', 'Allow the migration', 'needs_you', 'claude-opus', now - 2 * MIN, 'Writes the new table before the cutover.', { branch: 'feat/board', cli: 'claude', model: 'Opus', did: { files: 3, add: 40, del: 2 } }],
    [u(2), 'claude', 'Which port', 'needs_you', 'claude-sonnet', now - 9 * MIN, 'Pick 3000 or 5173.', { branch: 'feat/board', cli: 'claude', model: 'Sonnet' }],
    [u(3), 'cursor', 'Typecheck', 'working', 'composer', now - MIN, 'Running the project checks.', { cli: 'cursor', model: 'Composer' }],
    [u(4), 'claude', 'Lint the tokens', 'error', 'claude-sonnet', now - 20 * MIN, 'The check failed on the colour step.', { cli: 'claude', model: 'Sonnet' }],
    [u(5), 'gemini', 'Rename the copy', 'done', 'gemini', now - 3 * 60 * MIN, 'Settled yesterday.', { cli: 'gemini', model: 'Gemini', did: { files: 1, add: 4, del: 4 } }],
  ];
  for (const [id, kind, title, status, model, at, preview, labels] of rows) {
    ins.run(id, pid, kind, title, status, `prov-${id.slice(-4)}`, model, at - MIN, at, at, at, preview, JSON.stringify(labels));
  }
  db.close();
  return { pid };
}

const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);

async function shot(C, name) {
  const r = await C.send('Page.captureScreenshot', { format: 'png' });
  const file = join(OUT, name);
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  log('shot', file);
}

async function theme(C, name) {
  await C.eval(`localStorage.setItem('idx.theme', ${JSON.stringify(name)}); document.documentElement.dataset.theme = ${JSON.stringify(name)};`);
  await sleep(200);
}

async function size(bounds, w, h) {
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(bounds)}, {x:0,y:0,width:${w},height:${h}})`);
  await sleep(700);
}

try {
  const { pid } = await seed();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval('!!window.__idxTest'), 30000);
  await sleep(800);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await sleep(400);

  const attention = [
    { sessionId: u(1), projectId: pid, kind: 'permission', since: Date.now() - 2 * MIN, summary: 'Writes the new table before the cutover.' },
    { sessionId: u(2), projectId: pid, kind: 'question', since: Date.now() - 9 * MIN, summary: 'Pick 3000 or 5173.' },
  ];
  await T(C, `const st = s.getState();
    const sessions = { ...st.sessions };
    for (const id of Object.keys(sessions)) {
      const t = sessions[id].title;
      const status = t === 'Typecheck' ? 'working' : t === 'Lint the tokens' ? 'error' : sessions[id].status;
      sessions[id] = { ...sessions[id], status };
    }
    const work = Object.values(sessions).find((x) => x.title === 'Typecheck');
    s.setState({ sessions, attention: ${JSON.stringify(attention)}, activity: work ? { [work.id]: { kind: 'compacting' } } : {} });
    s.actions.openCockpit();
    return 1`);
  await until('board', () => C.eval(`document.querySelector('[data-cockpit]') ? true : null`), 10000);

  for (const [w, h] of [[1440, 900], [3840, 2160]]) {
    await size(first.id, w, h);
    for (const mode of ['dark', 'light']) {
      await theme(C, mode);
      if (w === 1440 && mode === 'dark') log('age', await C.eval(`(() => { const row = document.querySelector('[data-cockpit] [aria-current=true]'); const age = row?.querySelector('.tabular-nums'); if (!age) return 'missing'; const a = age.getBoundingClientRect(); const r = row.getBoundingClientRect(); return JSON.stringify({ ageRight: Math.round(a.right), rowRight: Math.round(r.right), gap: Math.round(r.right - a.right) }); })()`));
      if (mode === 'dark') {
        await C.eval(`[...document.querySelectorAll('[data-cockpit] button')].find((b) => b.innerText.includes('Lint the tokens'))?.click()`);
        await sleep(150);
        await shot(C, `after-board-error-${mode}-${w}.png`);
        await C.eval(`[...document.querySelectorAll('[data-cockpit] button')].find((b) => b.innerText.includes('Allow the migration'))?.click()`);
        await sleep(100);
      }
      await shot(C, `after-board-waiting-${mode}-${w}.png`);
      await C.eval(`[...document.querySelectorAll('[role=tab]')].find((b) => b.innerText.includes('All'))?.click()`);
      await sleep(200);
      await shot(C, `after-board-all-${mode}-${w}.png`);
      await C.eval(`[...document.querySelectorAll('[role=tab]')].find((b) => b.innerText.includes('Waiting'))?.click()`);
      await sleep(150);
    }
  }

  await T(C, `const st = s.getState();
    const sessions = {};
    for (const [id, row] of Object.entries(st.sessions)) sessions[id] = { ...row, status: row.status === 'needs_you' || row.status === 'error' ? 'done' : row.status };
    s.setState({ sessions, attention: [] });
    s.actions.openCockpit();
    return 1`);
  await sleep(250);
  await C.eval(`[...document.querySelectorAll('[role=tab]')].find((b) => b.innerText.includes('Waiting'))?.click()`);
  await sleep(200);
  for (const [w, h] of [[1440, 900], [3840, 2160]]) {
    await size(first.id, w, h);
    for (const mode of ['dark', 'light']) {
      await theme(C, mode);
      await shot(C, `after-board-caught-${mode}-${w}.png`);
    }
  }

  await T(C, `s.setState({ sessions: {}, attention: [], projects: {} }); return 1`);
  await sleep(200);
  for (const [w, h] of [[1440, 900], [3840, 2160]]) {
    await size(first.id, w, h);
    for (const mode of ['dark', 'light']) {
      await theme(C, mode);
      await shot(C, `after-board-empty-${mode}-${w}.png`);
    }
  }
  log('out', OUT);
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  if (run) await Promise.race([run.close().catch(() => {}), sleep(3000)]);
  process.exit(process.exitCode ?? 0);
}
