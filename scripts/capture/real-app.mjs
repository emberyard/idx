#!/usr/bin/env node
// Full-window captures of the real IDX renderer (hidden scratch app, fake driver, isolated data dir).
//
//   node scripts/capture/real-app.mjs [outDir]
//
// Requires `pnpm -r --if-present build` first (renderer dist + desktop out + host).
// Never touches the user's IDX data, Keychain, or /Applications/IDX.app.
// Writes before/after style names: <scene>-<theme>-<width>.png
// Scenes: empty, one-chat, tools, approval, error, queued, bypass, running, working (hover shots at 1440, plus 2560).
// CAPTURE_SIZES="1280x800,1440x900" overrides the default window sizes. CAPTURE_SCENES="running" limits the scenes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, openAllProjects, rendererFor, sleep, until } from '../live/lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-real-app-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-real-app-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const parseSizes = (raw) => {
  if (!raw?.trim()) return [[1440, 900], [3840, 2160]];
  return raw.split(',').map((entry) => {
    const [w, h] = entry.trim().toLowerCase().split('x').map((n) => Number(n));
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) throw new Error(`bad CAPTURE_SIZES entry: ${entry}`);
    return [w, h];
  });
};
const SIZES = parseSizes(process.env.CAPTURE_SIZES);
const THEMES = ['dark', 'light'];

const now = Date.now();
let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const project = await host.call('project.createSandbox', { asProject: true, name: 'IDX chat' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const sess = (id, title, status = 'idle') => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, ?, ?, ?, ?)`).run(id, project.id, title, status, now, now, now);
  let ts = now - 40_000;
  const msg = (sessionId, id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sessionId, role, JSON.stringify(parts), ts++);
  const usage = { type: 'usage', inputTokens: 12000, outputTokens: 400, durationMs: 94000, costUsd: 0, totalCostUsd: 0, totalTokens: 12400 };

  sess('chat-empty', 'Empty chat');

  sess('chat-one', 'One reply');
  msg('chat-one', 'u1', 'user', [{ type: 'text', text: 'Rename the quiet column and leave the tests that pin the title.' }]);
  msg('chat-one', 'a1', 'assistant', [{ type: 'text', text: 'The answer sits in the page. Tool rows stay one line until you open them.' }]);

  sess('chat-tools', 'Tool run');
  msg('chat-tools', 'tu', 'user', [{ type: 'text', text: 'Run the chat tests and edit the step row.' }]);
  msg('chat-tools', 'ta', 'assistant', [
    { type: 'text', text: 'I will run the renderer tests, then edit the step.' },
    { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test', description: 'Run pnpm test' } },
    { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: `${project.path}/apps/renderer/src/chat/ToolStep.tsx` } },
    { type: 'tool_use', id: 't3', name: 'Edit', input: { file_path: `${project.path}/apps/renderer/src/chat/ToolStep.tsx`, old_string: 'badge', new_string: 'title' } },
  ]);
  msg('chat-tools', 'tool:t1', 'tool', [{ type: 'tool_result', id: 't1', output: 'exit 0\n14 passed', isError: false }]);
  msg('chat-tools', 'tool:t2', 'tool', [{ type: 'tool_result', id: 't2', output: 'export function ToolStep', isError: false }]);
  msg('chat-tools', 'tool:t3', 'tool', [{ type: 'tool_result', id: 't3', output: 'updated', isError: false }]);
  msg('chat-tools', 'ta2', 'assistant', [{ type: 'text', text: 'The step title already names the server and the tool. The extra badge is gone.' }]);
  msg('chat-tools', 'turn:tools', 'system', [{ type: 'worked', durationMs: 94000, toolCount: 3 }, { type: 'files_changed', files: [{ path: 'apps/renderer/src/chat/ToolStep.tsx', add: 12, del: 3 }], diff: true }, usage]);

  sess('chat-approval', 'Approval waiting', 'needs_you');
  msg('chat-approval', 'au', 'user', [{ type: 'text', text: 'Push the branch.' }]);
  msg('chat-approval', 'aa', 'assistant', [{ type: 'text', text: 'I need you to allow the push.' }, { type: 'tool_use', id: 'ap1', name: 'Bash', input: { command: 'git push origin HEAD', description: 'Push the branch' } }]);
  db.prepare(`INSERT INTO permissions (id, session_id, tool, input, suggestions, resolved_as, ts, meta) VALUES (?, ?, ?, ?, '[]', NULL, ?, NULL)`).run(
    'perm-1', 'chat-approval', 'Bash', JSON.stringify({ command: 'git push origin HEAD' }), now,
  );

  sess('chat-error', 'Stopped chat', 'error');
  msg('chat-error', 'eu', 'user', [{ type: 'text', text: 'Keep going.' }]);
  msg('chat-error', 'ea', 'assistant', [{ type: 'text', text: 'The service was busy.' }]);
  db.prepare(`UPDATE sessions SET last_error = ? WHERE id = 'chat-error'`).run('API Error: 529 The service was busy. Send a message to start it again.');

  sess('chat-queued', 'Queued message');
  msg('chat-queued', 'qu', 'user', [{ type: 'text', text: 'Ship the quieter column.' }]);
  msg('chat-queued', 'qa', 'assistant', [{ type: 'text', text: 'Working on the column.' }]);
  // A persisted outbox is handed back to the composer on launch (IDX-199). The bubble is the live queue row.

  sess('chat-running', 'Running chat');
  msg('chat-running', 'ru', 'user', [{ type: 'text', text: 'Look through the tests and tell me what is slow.' }]);
  msg('chat-running', 'ra', 'assistant', [{ type: 'text', text: 'Reading the test files first.' }, { type: 'tool_use', id: 'rt1', name: 'Read', input: { file_path: `${project.path}/README.md` } }]);

  sess('chat-bypass', 'Bypass notice');
  msg('chat-bypass', 'bu', 'user', [{ type: 'text', text: 'Deploy the preview.' }]);
  msg('chat-bypass', 'bn', 'assistant', [{ type: 'notice', kind: 'info', title: 'Stop asking?', bypassOffer: { projectId: project.id, key: 'publish:preview', label: 'Publish or deploy', project: 'IDX chat' } }]);

  db.close();

  run = await launch(DIR, PORTS, { IDX_FAKE_HOLD_STEPS: '12', IDX_FAKE_HOLD_MATCH: 'leave the tests that pin the title.' });
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(400);

  const openChat = async (title) => {
    // Needs you chats are [data-needs-row], not [data-chat-row] (they leave the project list).
    const ok = await M.eval(`(() => {
      const title = ${JSON.stringify(title)};
      const hit = (b) => (b.innerText ?? '').includes(title) || (b.getAttribute('aria-label') ?? '').includes(title);
      const b = [...document.querySelectorAll('[data-chat-row] button, [data-needs-row] button')].find(hit);
      b?.scrollIntoView({ block: 'nearest' });
      b?.click();
      return !!b;
    })()`);
    if (!ok) throw new Error(`chat not in the sidebar: ${title}`);
    await sleep(700);
  };
  const theme = (t) => M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  const scenes = [
    ['empty', 'Empty chat'],
    ['one-chat', 'One reply'],
    ['tools', 'Tool run'],
    ['approval', 'Approval waiting'],
    ['error', 'Stopped chat'],
    ['queued', 'Queued message'],
    ['running-panel', 'Running chat'],
    ['bypass', 'Bypass notice'],
    ['running', 'Running now'],
    ['working', 'One reply'],
  ];

  const only = (process.env.CAPTURE_SCENES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const [scene, title] of scenes) {
    if (only.length > 0 && !only.includes(scene)) continue;
    if (scene !== 'running') await openChat(title);
    if (scene === 'queued') {
      // Dev builds expose the store. A host restart never keeps a queued row, so the shot plants the real bubble.
      await M.eval(`(() => { const t = window.__idxTest; if (!t) return 'no-hook'; const id = 'chat-queued'; t.setState((s) => ({ messages: { ...s.messages, [id]: [...(s.messages[id] ?? []), { id: 'out-1', sessionId: id, role: 'user', ts: Date.now(), queued: true, queuedAs: 'next', heldBy: 'cli', parts: [{ type: 'text', text: 'Still waiting · next' }] }] } })); return 'ok'; })()`);
      await sleep(300);
    }
    if (scene === 'running-panel') {
      // The window restored with the Changes tab open; the chat is working and has no file changes yet. The panel must stay closed.
      await M.eval(`(() => { const t = window.__idxTest; if (!t) return 'no-hook'; t.setState((s) => ({ sessions: { ...s.sessions, 'chat-running': { ...s.sessions['chat-running'], status: 'working' } }, rightPanel: { open: true, tab: 'diff' } })); return 'ok'; })()`);
      await sleep(500);
    }
    if (scene === 'tools') {
      await M.eval(`document.querySelector('[role=log] [data-work-label]')?.closest('button')?.click()`);
      await sleep(300);
    }
    if (scene === 'running') {
      const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', title: 'Running now' });
      await until('running row', () => M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button, [data-needs-row="${chat.id}"] button')`), 10000);
      await M.eval(`document.querySelector('[data-chat-row="${chat.id}"] button, [data-needs-row="${chat.id}"] button').click()`);
      await sleep(500);
      const earlier = Array.from({ length: 28 }, (_, i) => `Earlier note ${i + 1}: the quiet column stays where it was.`).join('\n');
      await host.call('session.send', { id: chat.id, input: { text: earlier } });
      await until('earlier turn finished', async () => {
        const st = (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.status;
        return st === 'done' || st === 'idle' ? st : null;
      }, 15000);
      await host.call('session.send', { id: chat.id, input: { text: 'Rewrite the quiet column and leave the tests that pin the title.' } });
      await until('hold is working', async () => {
        const st = (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.status;
        return st === 'working' ? st : null;
      }, 15000);
      await until('work row', () => M.eval(`!!document.querySelector('[role=log] [data-work-label]')`), 10000);
      await M.eval(`(() => { if (document.querySelector('[data-steps]')) return; document.querySelector('[role=log] [data-work-label]')?.closest('button')?.click(); })()`);
      await sleep(200);
      await until('steps in the transcript', () => M.eval(`document.querySelector('[data-steps] [data-earlier-steps], [data-steps] [data-tool-step]') ? true : null`), 8000);
      // A tall queued bubble puts its "Queued · …" line on the last step (the live steps are position:absolute) and leaves the status line under that panel.
      const waiting = `Still waiting on the quieter column. ${'Leave the tests that pin the title. '.repeat(8)}`;
      await host.call('session.send', { id: chat.id, input: { text: waiting } });
      await until('queued line', () => M.eval(`(document.querySelector('[data-queued-state]')?.innerText ?? '').startsWith('Queued') ? true : null`), 8000);
      await M.eval(`document.querySelector('[data-transcript-scroller]')?.scrollTo(0, 1e9)`);
      await sleep(300);
    }

    if (scene === 'working') {
      await M.eval(`(() => { const s = __idxTest.getState(); const id = Object.values(s.sessions).find((x) => x.title === 'One reply')?.id; if (!id) return 'missing'; __idxTest.setState({ sessions: { ...s.sessions, [id]: { ...s.sessions[id], status: 'working' } } }); return id; })()`);
      await sleep(300);
    }
    const sizes = scene === 'working' ? [...SIZES, [2560, 1440]] : SIZES;
    for (const [w, h] of sizes) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
      // Retina capture of a 3840 window exceeds the CDP screenshot budget. Force a 1x layout viewport.
      await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      for (const t of THEMES) {
        await theme(t);
        await M.eval(`document.querySelectorAll('[data-toast-region] button[aria-label="Dismiss"]').forEach((b) => b.click())`);
        await sleep(250);
        await M.eval(`document.querySelectorAll('[data-toast-region] button[aria-label="Dismiss"]').forEach((b) => b.click())`);
        await sleep(150);
        const file = join(OUT, `after-${scene}-${t}-${w}.png`);
        await M.shot(file);
        console.log(file);
        if (scene === 'working' && w === 1440) {
          const box = await M.eval(`(() => { const b = document.querySelector('[data-stop]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
          if (box) {
            await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
            await sleep(200);
            const hover = join(OUT, `after-${scene}-hover-${t}-${w}.png`);
            await M.shot(hover);
            console.log(hover);
          }
        }
      }
    }
  }
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ out: OUT, data: DIR, scenes: scenes.map((s) => s[0]), sizes: SIZES, themes: THEMES }, null, 2));
  console.log(`done ${OUT}`);
} finally {
  if (run) await run.close();
}
