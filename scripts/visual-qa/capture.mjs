#!/usr/bin/env node
// IDX-1028 visual QA capture. Hidden scratch IDX Dev, fake driver, isolated data dir. CDP screenshots only.
//   node scripts/visual-qa/capture.mjs [outDir]
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, log, openProject, rendererFor, sleep, until } from '../live/lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-vqa-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-vqa-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAT = { empty: u(1), short: u(2), long: u(3), stream: u(4), err: u(5), wait: u(6), queue: u(7), bypass: u(8) };
let run;
const now = Date.now();
const MIN = 60_000;

function seed(projectId) {
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const cols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
  const base = ['id', 'project_id', 'profile_id', 'kind', 'title', 'status', 'provider_session_id', 'created_at', 'updated_at', 'last_event_at'];
  for (const extra of ['last_activity_at', 'pinned', 'preview', 'permission_mode', 'archived']) if (cols.has(extra)) base.push(extra);
  const ins = db.prepare(`INSERT INTO sessions (${base.join(', ')}) VALUES (${base.map(() => '?').join(', ')})`);
  const sess = (id, title, status, mode, kind = 'claude') => {
    const row = {
      id, project_id: projectId, profile_id: 'personal', kind, title, status,
      provider_session_id: `prov-${id.slice(-4)}`, created_at: now - 5 * 60 * MIN, updated_at: now, last_event_at: now,
      last_activity_at: now, pinned: 0, preview: title, permission_mode: mode, archived: 0,
    };
    ins.run(...base.map((c) => row[c]));
  };
  sess(CHAT.empty, 'Empty draft', 'idle', 'ask');
  sess(CHAT.short, 'Rename the button', 'idle', 'ask');
  sess(CHAT.long, 'Long design review', 'idle', 'accept-edits');
  sess(CHAT.stream, 'Streaming reply', 'working', 'ask');
  sess(CHAT.err, 'Failed start', 'error', 'ask');
  sess(CHAT.wait, 'Needs a go-ahead', 'needs_you', 'ask');
  sess(CHAT.queue, 'Queued follow-ups', 'working', 'ask');
  sess(CHAT.bypass, 'Bypass is on', 'idle', 'bypass', 'grok');
  let m = 0;
  const msg = (sid, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m${++m}`, sid, role, JSON.stringify(parts), ts);
  msg(CHAT.short, 'user', [{ type: 'text', text: 'Rename the primary button to Save.' }], now - 20 * MIN);
  msg(CHAT.short, 'assistant', [{ type: 'text', text: 'Done. The button now says Save.' }], now - 19 * MIN);
  const paras = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}. The review covers spacing, type size, and where the controls sit. This line is long enough to wrap on a laptop and still leave a ragged edge on a wide display.`);
  msg(CHAT.long, 'user', [{ type: 'text', text: 'Read the whole design and list what is wrong.' }], now - 2 * 60 * MIN);
  msg(CHAT.long, 'assistant', [{ type: 'text', text: paras.join('\n\n') }], now - 110 * MIN);
  msg(CHAT.stream, 'user', [{ type: 'text', text: 'Keep writing the notes.' }], now - 2 * MIN);
  msg(CHAT.stream, 'assistant', [{ type: 'text', text: 'Here is the first half of the note, still arriving' }], now - MIN);
  msg(CHAT.err, 'user', [{ type: 'text', text: 'Start the check.' }], now - 15 * MIN);
  msg(CHAT.err, 'system', [{ type: 'error', message: 'The agent stopped before it answered. The CLI exited with code 1.' }], now - 14 * MIN);
  msg(CHAT.wait, 'user', [{ type: 'text', text: 'Run the tests.' }], now - 12 * MIN);
  msg(CHAT.wait, 'assistant', [{ type: 'text', text: 'I need a go-ahead before I run pnpm test.' }], now - 11 * MIN);
  msg(CHAT.queue, 'user', [{ type: 'text', text: 'Draft the release note.' }], now - 8 * MIN);
  msg(CHAT.queue, 'assistant', [{ type: 'text', text: 'Writing the first paragraph.' }], now - 7 * MIN);
  msg(CHAT.bypass, 'user', [{ type: 'text', text: 'Ship the small copy fix.' }], now - 40 * MIN);
  msg(CHAT.bypass, 'assistant', [{ type: 'text', text: 'Bypass is on, so file edits will not ask first.' }], now - 39 * MIN);
  db.prepare('INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)').run(CHAT.wait, projectId, 'permission', now - 10 * MIN);
  db.close();
}

async function shot(C, name) {
  const r = await C.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
  log('shot', name);
}

async function main() {
  const project = join(DIR, 'projects', 'visual');
  const other = join(DIR, 'projects', 'other');
  mkdirSync(project, { recursive: true });
  mkdirSync(other, { recursive: true });
  writeFileSync(join(project, 'README.md'), '# Visual\n\nA short readme so Files has something to show.\n');
  writeFileSync(join(project, 'notes.md'), '# Notes\n\n' + 'line\n'.repeat(80));
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '1' });
  const host = await hostRpc(DIR);
  await until('host', () => host.call('host.ping', {}).then(() => true));
  const pid = (await host.call('project.create', { path: project, name: 'Visual QA' })).id;
  const pid2 = (await host.call('project.create', { path: other, name: 'Second project with a very long name that should not fit' })).id;
  host.close();
  await run.close();
  run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 20000);
  seed(pid);
  mkdirSync(join(DIR, 'projects', 'other'), { recursive: true });
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '1' });
  const first = await until('window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval('!!window.__idxTest'), 40000);
  await sleep(600);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /Skip for now|Not now|Close/.test(b.innerText))?.click()`);
  const setSize = async (w, h) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await sleep(450);
  };
  const theme = async (t) => { await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}; try { localStorage.setItem('idx-theme', ${JSON.stringify(t)}); } catch {}`); await sleep(200); };
  const sizes = [[1440, 900], [900, 700]];
  const wide = [3840, 1200];
  await setSize(1440, 900);
  await theme('light');
  await C.eval(`window.__idxTest.actions.openHome()`);
  await sleep(500);
  await shot(C, 'home-light-1440');
  await theme('dark');
  await shot(C, 'home-dark-1440');
  await theme('light');
  await openProject(C, pid);
  await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(pid)})`);
  await sleep(700);
  await shot(C, 'sidebar-light-1440');
  for (const [id, name] of [[CHAT.empty, 'empty'], [CHAT.short, 'short'], [CHAT.long, 'long'], [CHAT.stream, 'stream'], [CHAT.err, 'error'], [CHAT.wait, 'approval'], [CHAT.queue, 'queued'], [CHAT.bypass, 'bypass']]) {
    await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(id)})`);
    await sleep(450);
    if (name === 'approval') {
      await C.eval(`(() => { const s = window.__idxTest; const st = s.getState();
        s.setState({ permissions: { ...st.permissions, ${JSON.stringify(id)}: [{ id: 'p1', sessionId: ${JSON.stringify(id)}, tool: 'Bash', input: { command: 'pnpm test' }, ts: Date.now(), title: 'Run pnpm test?', description: 'Run the suite' }] },
          attention: [...st.attention.filter(a => a.sessionId !== ${JSON.stringify(id)}), { sessionId: ${JSON.stringify(id)}, projectId: ${JSON.stringify(pid)}, kind: 'permission', since: Date.now()-600000, summary: 'Run pnpm test?' }] });
      })()`);
      await sleep(300);
    }
    if (name === 'queued') {
      await C.eval(`(() => { const box = document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'); if (box) box.focus(); })()`);
    }
    await shot(C, `chat-${name}-light-1440`);
  }
  await theme('dark');
  await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.wait)})`);
  await sleep(300);
  await shot(C, 'chat-approval-dark-1440');
  await theme('light');
  await C.eval(`window.__idxTest.actions.openSettings('general')`);
  await sleep(400);
  const pages = ['general', 'chats', 'appearance', 'permissions', 'profiles', 'connections', 'phone', 'rules', 'instructions', 'context', 'shortcuts', 'data', 'archive', 'labs', 'usage', 'diagnostics', 'time', 'about', 'notices'];
  for (const page of pages) {
    await C.eval(`window.__idxTest.actions.openSettings(${JSON.stringify(page)})`);
    await sleep(280);
    await shot(C, `settings-${page}-light-1440`);
  }
  await theme('dark');
  await C.eval(`window.__idxTest.actions.openSettings('appearance')`);
  await sleep(250);
  await shot(C, 'settings-appearance-dark-1440');
  await C.eval(`window.__idxTest.actions.openSettings('usage')`);
  await sleep(250);
  await shot(C, 'settings-usage-dark-1440');
  await theme('light');
  await C.eval(`window.__idxTest.actions.closeSettings()`);
  await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.short)})`);
  await sleep(300);
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
  await sleep(300);
  await shot(C, 'palette-light-1440');
  await C.eval(`window.__idxTest.actions.setPaletteOpen(false)`);
  for (const panel of ['files', 'browser', 'terminal']) {
    await C.eval(`window.__idxTest.actions.openPanel(${JSON.stringify(panel)})`).catch(() => null);
    await sleep(500);
    await shot(C, `panel-${panel}-light-1440`);
  }
  await theme('dark');
  await C.eval(`window.__idxTest.actions.openPanel('terminal')`).catch(() => null);
  await sleep(400);
  await shot(C, 'panel-terminal-dark-1440');
  await theme('light');
  await setSize(900, 700);
  await C.eval(`window.__idxTest.actions.closeSettings(); window.__idxTest.actions.openHome()`);
  await sleep(400);
  await shot(C, 'home-light-900');
  await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.long)})`);
  await sleep(400);
  await shot(C, 'chat-long-light-900');
  await setSize(wide[0], wide[1]);
  await shot(C, 'chat-long-light-3840');
  await C.eval(`window.__idxTest.actions.openHome()`);
  await sleep(400);
  await shot(C, 'home-light-3840');
  await C.eval(`window.__idxTest.actions.openSettings('general')`);
  await sleep(300);
  await shot(C, 'settings-general-light-3840');
  writeFileSync(join(OUT, 'meta.json'), JSON.stringify({ out: OUT, dir: DIR, pid, pid2, chats: CHAT }, null, 2));
  log('done', OUT);
}

try { await main(); }
finally { if (run) await run.close(); }
