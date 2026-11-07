#!/usr/bin/env node
// Full-window shots of the real IDX Dev renderer (hidden Electron, fake driver, scratch data).
// Not a HTML mock. Build first: pnpm -r --if-present build
//
//   node scripts/capture/real-app.mjs [outDir]
//
// Writes after-<scene>-<dark|light>-<width>.png at 1440 and 3840.
// Scenes: home-empty, one-chat, long-chat, approval, error, queued, bypass, usage, appearance.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, rendererFor, sleep, until, livePorts } from '../live/lib.mjs';

const ONLY = process.env.ONLY ?? '';
const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-1042-real-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1042-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const SIZES = [[1440, 900], [3840, 2160]];

function seed(projectId) {
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, status, mode = 'ask') => {
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, permission_mode, provider_session_id, created_at, updated_at, last_event_at)
      VALUES (?, ?, 'personal', 'claude', ?, ?, ?, NULL, ?, ?, ?)`).run(id, projectId, title, status, mode, now - 60_000, now - 30_000, now - 10_000);
  };
  sess('chat-one', 'Rename the sidebar cache', 'idle');
  sess('chat-long', 'Sidebar shows a chat twice after rename', 'idle');
  sess('chat-error', 'Archive export failed', 'error');
  sess('chat-queued', 'Add a keyboard shortcut for panels', 'working');
  sess('chat-bypass', 'Publish the release notes', 'idle', 'bypass');
  const ins = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  let ts = now - 80_000;
  ins.run('one-u', 'chat-one', 'user', JSON.stringify([{ type: 'text', text: 'The sidebar shows the same chat twice after a rename. Can you look?' }]), ts++);
  ins.run('one-a', 'chat-one', 'assistant', JSON.stringify([{ type: 'text', text: 'The row is stored twice: once under the old title and once after the rename event. I would drop the stale cache entry when the title changes.' }]), ts++);
  const long = [
    ['u', 'user', [{ type: 'text', text: 'The sidebar shows a chat twice right after I rename it. Find out why and fix it.' }]],
    ['tu', 'assistant', [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/sidebar/useSessions.ts' } }]],
    ['tr', 'assistant', [{ type: 'tool_result', id: 't1', output: 'src/sidebar/useSessions.ts:40: const cache = new SidebarCache(host);\nsrc/sidebar/useSessions.ts:88: cache.set(id, row);', isError: false }]],
    ['tg', 'assistant', [{ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'SidebarCache', path: 'src' } }]],
    ['tgr', 'assistant', [{ type: 'tool_result', id: 't2', output: 'src/sidebar/SidebarCache.ts:12: export class SidebarCache', isError: false }]],
    ['tb', 'assistant', [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'pnpm test -- sidebar' } }]],
    ['tbr', 'assistant', [{ type: 'tool_result', id: 't3', output: 'Test Files  1 passed\nTests  4 passed', isError: false }]],
    ['a', 'assistant', [{ type: 'text', text: 'The cache keeps the old title as its own row. Clearing that key on rename leaves one row. The sidebar test covers the rename.' }]],
  ];
  for (const [id, role, parts] of long) ins.run(`long-${id}`, 'chat-long', role, JSON.stringify(parts), ts++);
  ins.run('err-u', 'chat-error', 'user', JSON.stringify([{ type: 'text', text: 'Export the archive to ~/Desktop/idx-archive.zip' }]), ts++);
  ins.run('err-n', 'chat-error', 'system', JSON.stringify([{ type: 'notice', kind: 'info', tone: 'error', title: 'Export failed', detail: 'The destination folder is not writable.' }]), ts++);
  ins.run('q-u', 'chat-queued', 'user', JSON.stringify([{ type: 'text', text: 'Add a shortcut that focuses the right-hand panel.' }]), ts++);
  ins.run('q-a', 'chat-queued', 'assistant', JSON.stringify([{ type: 'tool_use', id: 'tq', name: 'Read', input: { file_path: 'src/shell/keybindings.ts' } }]), ts++);
  ins.run('by-u', 'chat-bypass', 'user', JSON.stringify([{ type: 'text', text: 'Publish the release notes to the site.' }]), ts++);
  const day = new Date(now).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, in_total, out, cost_usd, cost_source, duration_ms, session_id, project_id)
    VALUES ('eat-1', 'turn', ?, ?, 'claude', 'chat', 'personal', 12000, 4000, NULL, 'none', 90000, 'chat-one', ?)`).run(now - 20_000, day, projectId);
  ins.run('by-n', 'chat-bypass', 'system', JSON.stringify([{
    type: 'notice', kind: 'info', tone: 'warning', title: 'Ran in Bypass',
    bypassRan: { kinds: ['Publish or deploy'], undo: 'Unpublish the page from the site admin.' },
    approval: { command: 'pnpm publish:notes', level: 'serious', reason: 'Publish or deploy' },
  }]), ts++);
  db.close();
}

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const folder = join(DIR, 'projects', 'idx');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'README.md'), '# idx\n');
  const firstEmpty = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const emptyC = await rendererFor(PORTS, firstEmpty.id);
  await until('window ready', () => emptyC.eval(`!!window.__idxTest`), 30000);
  await emptyC.eval(`window.__idxTest.actions.openHome()`);
  await until('home', () => emptyC.eval(`!!document.querySelector('[data-home-page], [data-home-section]')`), 10000);
  for (const theme of ['dark', 'light']) {
    await emptyC.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await emptyC.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)};`);
    await sleep(200);
    for (const [w, h] of SIZES) {
      await emptyC.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      const file = join(OUT, `after-home-empty-${theme}-${w}.png`);
      await emptyC.shot(file);
      console.log(file);
    }
  }
  const project = await host.call('project.create', { path: folder });
  host.close();
  await run.close();
  run = undefined;
  seed(project.id);
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('window ready', () => C.eval(`!!window.__idxTest`), 30000);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);

  const themeOf = async (theme) => {
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await C.eval(`localStorage.setItem('idx.theme', ${JSON.stringify(theme)}); document.documentElement.dataset.theme = ${JSON.stringify(theme)};`);
    await sleep(200);
  };
  const sizeOf = async (w, h) => {
    await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(350);
  };
  const shot = async (scene, theme, w) => {
    const file = join(OUT, `after-${scene}-${theme}-${w}.png`);
    await C.shot(file);
    console.log(file);
  };
  const frames = async (scene, before) => {
    for (const theme of ['dark', 'light']) {
      await themeOf(theme);
      for (const [w, h] of SIZES) {
        await sizeOf(w, h);
        if (before) await before();
        await shot(scene, theme, w);
      }
    }
  };
  const open = async (id) => {
    await C.eval(`window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(id)})`);
    await sleep(700);
  };

  if (!ONLY || ONLY === 'one-chat') {
  await open('chat-one');
  await until('one chat', () => C.eval(`document.body.innerText.includes('stale cache entry')`), 8000);
  await frames('one-chat');
  }
  if (!ONLY) {
  await open('chat-long');
  await until('long chat', () => C.eval(`document.body.innerText.includes('Sidebar shows a chat twice')`), 8000);
  await C.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Worked/.test(x.innerText || '')); if (b) b.click(); return !!b; })()`);
  await sleep(300);
  await frames('long-chat');

  await open('chat-error');
  await until('error', () => C.eval(`document.body.innerText.includes('Export failed')`), 8000);
  await C.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Export failed/.test(x.innerText || '')); if (b) b.click(); return !!b; })()`);
  await sleep(250);
  await frames('error');

  await open('chat-queued');
  await C.eval(`window.__idxTest.setState((s) => ({ messages: { ...s.messages, 'chat-queued': [...(s.messages['chat-queued'] ?? []), { id: 'q-wait', sessionId: 'chat-queued', role: 'user', parts: [{ type: 'text', text: 'Also run the sidebar tests when the shortcut lands.' }], ts: Date.now(), queued: true }] } }))`);
  await sleep(400);
  await frames('queued');

  await open('chat-bypass');
  await until('bypass', () => C.eval(`/Bypass/i.test(document.body.innerText)`), 8000);
  await frames('bypass');

  try {
    await open('chat-one');
    await C.eval(`(() => { const t = window.__idxTest; const sid = 'chat-one'; const card = { id: 'perm-a', sessionId: sid, tool: 'Bash', input: { command: 'rm -rf ./build && make' }, suggestions: [], ts: Date.now(), allowAlways: true, defaultToNo: false, isQuestion: false }; t.setState((s) => ({ permissions: { ...s.permissions, [sid]: [card] } })); return true; })()`);
    await sleep(500);
    const seen = await C.eval(`document.body.innerText.includes('Allow') || document.body.innerText.includes('rm -rf')`);
    if (!seen) throw new Error('approval card did not render');
    await frames('approval');
  } catch (err) {
    console.error('approval scene skipped:', err.message);
  }
  }

  if (!ONLY || ONLY === 'usage') {
  await C.eval(`window.__idxTest.actions.openSettings('usage')`);
  await until('usage', () => C.eval(`!!document.querySelector('[data-usage-page], [data-usage-cards]')`), 10000);
  await C.eval(`window.__idxTest.setState((s) => ({ usage: { ...s.usage, personal: { accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 64, status: 'allowed', resetsAt: Date.now() + 3 * 86400000 }], check: { at: Date.now(), source: 'sdk-usage', basis: 'measured', ok: true } } } }))`);
  const eater = await until('usage table', () => C.eval(`!!document.querySelector('[data-eater]')`), 8000).catch(() => false);
  console.log('eater row', eater);
  await frames('usage', async () => {
    await C.eval(`document.querySelector('[data-usage-activity]')?.scrollIntoView({ block: 'start' })`);
    await sleep(150);
  });
  }

  if (!ONLY || ONLY === 'appearance') {
  await C.eval(`window.__idxTest.actions.openSettings('appearance')`);
  await until('appearance', () => C.eval(`!!document.querySelector('[aria-label="Color scheme"]')`), 10000);
  await frames('appearance');
  }

  host.close();
  console.log('out', OUT);
} finally {
  if (run) await run.close();
}
