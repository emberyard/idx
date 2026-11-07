#!/usr/bin/env node
// Same scenes, same fixtures, real renderer. Isolated scratch data only.
//
//   node scripts/capture/scenes.mjs --worktree <path> --out <dir> --label baseline|current
//
// baseline writes before-<scene>-<theme>-<width>.png
// current writes after-<scene>-<theme>-<width>.png
// A scene the build cannot open is recorded as "new surface" (missing-<scene>.txt), not a fake pair.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
const get = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : fallback;
};
const WORK = get('--worktree', process.cwd());
const OUT = get('--out', mkdtempSync(join(tmpdir(), 'idx-scenes-')));
const LABEL = get('--label', 'current');
const prefix = LABEL === 'baseline' ? 'before' : 'after';
mkdirSync(OUT, { recursive: true });

const liveUrl = pathToFileURL(join(WORK, 'scripts/live/lib.mjs')).href;
const { hostRpc, launch, livePorts, openAllProjects, rendererFor, sleep, until } = await import(liveUrl);

const sha = execFileSync('git', ['-C', WORK, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const SIZES = [[1440, 900], [3840, 2160]];
const WIDE = new Set(['home', 'empty', 'one-chat', 'tools', 'approval', 'approval-danger', 'error', 'queued', 'bypass', 'sidebar', 'palette', 'appearance']);
const THEMES = ['dark', 'light'];
const missing = [];
const shot = [];

const now = Date.now();
const DIR = mkdtempSync(join(tmpdir(), 'idx-scenes-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
let run;

const noteMissing = (scene, why) => {
  missing.push({ scene, why });
  writeFileSync(join(OUT, `missing-${scene}.txt`), `new surface\n${why}\n`);
  console.log(`new surface ${scene}: ${why}`);
};

try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const project = await host.call('project.createSandbox', { asProject: true, name: 'IDX chat' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => {
    try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; }
  }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const sess = (id, title, status = 'idle') => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, ?, ?, ?, ?)`).run(id, project.id, title, status, now, now, now);
  let ts = now - 80_000;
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
    { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'apps/renderer/src/chat/ToolStep.tsx' } },
    { type: 'tool_use', id: 't3', name: 'Edit', input: { file_path: 'apps/renderer/src/chat/ToolStep.tsx', old_string: 'badge', new_string: 'title' } },
  ]);
  msg('chat-tools', 'tool:t1', 'tool', [{ type: 'tool_result', id: 't1', output: 'exit 0\n14 passed', isError: false }]);
  msg('chat-tools', 'tool:t2', 'tool', [{ type: 'tool_result', id: 't2', output: 'export function ToolStep', isError: false }]);
  msg('chat-tools', 'tool:t3', 'tool', [{ type: 'tool_result', id: 't3', output: 'updated', isError: false }]);
  msg('chat-tools', 'ta2', 'assistant', [{ type: 'text', text: 'The step title already names the server and the tool. The extra badge is gone.' }]);
  msg('chat-tools', 'turn:tools', 'system', [{ type: 'worked', durationMs: 94000, toolCount: 3 }, { type: 'files_changed', files: [{ path: 'apps/renderer/src/chat/ToolStep.tsx', add: 12, del: 3 }], diff: true }, usage]);

  const permit = (id, sessionId, command) => db.prepare(`INSERT INTO permissions (id, session_id, tool, input, suggestions, resolved_as, ts, meta) VALUES (?, ?, 'Bash', ?, '[]', NULL, ?, NULL)`).run(
    id, sessionId, JSON.stringify({ command }), now,
  );
  sess('chat-approval', 'Approval waiting', 'needs_you');
  msg('chat-approval', 'au', 'user', [{ type: 'text', text: 'Push the branch.' }]);
  msg('chat-approval', 'aa', 'assistant', [{ type: 'text', text: 'I need you to allow the push.' }, { type: 'tool_use', id: 'ap1', name: 'Bash', input: { command: 'git push origin HEAD', description: 'Push the branch' } }]);
  permit('perm-1', 'chat-approval', 'git push origin HEAD');

  sess('chat-danger', 'Destructive command', 'needs_you');
  msg('chat-danger', 'du', 'user', [{ type: 'text', text: 'Clean the build output.' }]);
  msg('chat-danger', 'da', 'assistant', [{ type: 'text', text: 'This removes the build folder.' }, { type: 'tool_use', id: 'ap2', name: 'Bash', input: { command: 'rm -rf dist', description: 'Remove dist' } }]);
  permit('perm-2', 'chat-danger', 'rm -rf dist');

  sess('chat-error', 'Stopped chat', 'error');
  msg('chat-error', 'eu', 'user', [{ type: 'text', text: 'Keep going.' }]);
  msg('chat-error', 'ea', 'assistant', [{ type: 'text', text: 'The service was busy.' }]);
  db.prepare(`UPDATE sessions SET last_error = ? WHERE id = 'chat-error'`).run('API Error: 529 The service was busy. Send a message to start it again.');

  sess('chat-queued', 'Queued message');
  msg('chat-queued', 'qu', 'user', [{ type: 'text', text: 'Ship the quieter column.' }]);
  msg('chat-queued', 'qa', 'assistant', [{ type: 'text', text: 'Working on the column.' }]);

  sess('chat-bypass', 'Bypass notice');
  msg('chat-bypass', 'bu', 'user', [{ type: 'text', text: 'Deploy the preview.' }]);
  msg('chat-bypass', 'bn', 'assistant', [{ type: 'notice', kind: 'info', title: 'Stop asking?', bypassOffer: { projectId: project.id, key: 'publish:preview', label: 'Publish or deploy', project: 'IDX chat' } }]);

  for (let i = 1; i <= 14; i++) sess(`chat-side-${i}`, `Notes ${String(i).padStart(2, '0')}: release checklist`);
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row], [data-chat-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(400);

  const theme = async (t) => {
    await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}; document.documentElement.style.colorScheme = ${JSON.stringify(t)}`);
  };
  const dismiss = async () => {
    await M.eval(`document.querySelectorAll('[data-toast-region] button[aria-label="Dismiss"]').forEach((b) => b.click())`);
  };
  const grab = async (scene, t, w, h) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await theme(t);
    await dismiss();
    await sleep(280);
    await dismiss();
    const file = join(OUT, `${prefix}-${scene}-${t}-${w}.png`);
    await M.shot(file);
    shot.push(file);
    console.log(file);
  };
  const frames = async (scene) => {
    const sizes = SIZES.filter(([w]) => w === 1440 || WIDE.has(scene));
    for (const [w, h] of sizes) for (const t of THEMES) await grab(scene, t, w, h);
  };
  const openChat = async (title) => {
    for (let i = 0; i < 4; i++) {
      const more = await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((el) => /See \\d+ more/.test(el.innerText || '')); if (!b) return false; b.click(); return true; })()`);
      if (!more) break;
      await sleep(200);
    }
    const ok = await M.eval(`(async () => {
      const row = [...document.querySelectorAll('[data-chat-row]')].find((el) => (el.innerText || '').includes(${JSON.stringify(title)}));
      if (!row) return false;
      const id = row.getAttribute('data-chat-row');
      const t = window.__idxTest;
      const sess = t?.getState?.().sessions?.[id];
      if (t?.actions?.openChat && sess) { await t.actions.openChat(sess.projectId, id); return true; }
      row.querySelector('button')?.click();
      return true;
    })()`);
    if (!ok) return false;
    await sleep(700);
    return true;
  };
  const needChat = async (scene, title) => {
    if (await openChat(title)) return true;
    noteMissing(scene, `sidebar has no chat titled ${title}`);
    return false;
  };

  await M.eval(`window.__idxTest?.actions?.showProjects?.() || window.__idxTest?.setState?.({ view: 'projects' })`);
  await sleep(400);
  if (await M.eval(`document.body.innerText.includes('IDX') || document.querySelector('[data-project-row]')`)) await frames('home');
  else noteMissing('home', 'projects home did not render');

  if (await needChat('empty', 'Empty chat')) await frames('empty');
  if (await needChat('one-chat', 'One reply')) await frames('one-chat');
  if (await needChat('tools', 'Tool run')) {
    await M.eval(`document.querySelector('[role=log] [data-work-label]')?.closest('button')?.click()`);
    await sleep(200);
    await frames('tools');
  }
  if (await needChat('approval', 'Approval waiting')) await frames('approval');
  if (await needChat('approval-danger', 'Destructive command')) await frames('approval-danger');
  if (await needChat('error', 'Stopped chat')) await frames('error');
  if (await needChat('queued', 'Queued message')) {
    await M.eval(`(() => { const t = window.__idxTest; if (!t?.setState) return 'no-hook'; t.setState((s) => ({ messages: { ...s.messages, 'chat-queued': [...(s.messages['chat-queued'] ?? []), { id: 'out-1', sessionId: 'chat-queued', role: 'user', ts: Date.now(), queued: true, queuedAs: 'next', heldBy: 'cli', parts: [{ type: 'text', text: 'Still waiting · next' }] }] } })); return 'ok'; })()`);
    await sleep(250);
    await frames('queued');
  }
  if (await needChat('bypass', 'Bypass notice')) await frames('bypass');
  if (await needChat('sidebar', 'Notes 01: release checklist')) await frames('sidebar');

  const openedBoard = await M.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => /sub-agent|board/i.test(el.getAttribute('aria-label') || el.innerText || ''));
    if (b) { b.click(); return 'click'; }
    if (window.__idxTest?.setState) { window.__idxTest.setState({ rightPanel: { open: true, tab: 'details' } }); return 'panel'; }
    return '';
  })()`);
  if (openedBoard) { await sleep(400); await frames('board'); }
  else noteMissing('board', 'this build has no sub-agent board');

  const pal = await M.eval(`(() => { const t = window.__idxTest; if (t?.setState) { t.setState({ paletteOpen: true }); return true; } return false; })()`);
  if (pal) {
    await sleep(300);
    await frames('palette');
    await M.eval(`(() => { const i = document.querySelector('[role=dialog] input, [data-palette] input'); if (i) { i.focus(); i.value = 'appearance'; i.dispatchEvent(new InputEvent('input', { bubbles: true })); } })()`);
    await sleep(250);
    await frames('search');
    await M.eval(`window.__idxTest?.setState?.({ paletteOpen: false })`);
  } else noteMissing('palette', 'no command palette hook');

  const sections = ['appearance', 'profiles', 'connections', 'permissions', 'labs', 'usage', 'diagnostics', 'phone', 'data', 'general'];
  for (const section of sections) {
    const ok = await M.eval(`(() => { const a = window.__idxTest?.actions; if (!a?.openSettings) return false; a.openSettings(${JSON.stringify(section)}); return true; })()`);
    await sleep(350);
    const shown = ok && await M.eval(`document.body.innerText.length > 40`);
    if (!shown) { noteMissing(`settings-${section}`, `settings section ${section} did not open`); continue; }
    await frames(`settings-${section}`);
    if (section === 'appearance') await frames('appearance');
  }
  await M.eval(`window.__idxTest?.actions?.closeSettings?.()`);

  for (const tab of ['files', 'terminal', 'browser']) {
    const ok = await M.eval(`(() => { const a = window.__idxTest?.actions; if (a?.openPanel) { a.openPanel(${JSON.stringify(tab)}); return true; } if (window.__idxTest?.setState) { window.__idxTest.setState({ rightPanel: { open: true, tab: ${JSON.stringify(tab)} } }); return true; } return false; })()`);
    await sleep(400);
    if (ok) await frames(tab === 'terminal' ? 'terminals' : tab);
    else noteMissing(tab, `no ${tab} panel`);
  }

  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({
    label: LABEL, prefix, sha, worktree: WORK, out: OUT, data: DIR, missing, shotCount: shot.length, at: new Date().toISOString(),
  }, null, 2));
  writeFileSync(join(OUT, 'LABEL.txt'), `${LABEL} ${sha}\n`);
  console.log(`done ${OUT} sha ${sha} shots ${shot.length} missing ${missing.length}`);
} finally {
  if (run) await run.close();
}

// Phone web is a second pass. Failure here does not erase the desktop shots.
if (args.includes('--desktop-only')) process.exit(0);
const phoneIndex = join(WORK, 'apps/phone/index.html');
if (!existsSync(phoneIndex)) {
  for (const scene of ['phone-inbox', 'phone-chat', 'phone-approval', 'phone-settings']) noteMissing(scene, 'no phone web app in this tree');
  process.exit(0);
}
const port = 47000 + (LABEL === 'baseline' ? 7 : 11);
const vite = spawn(process.execPath, [join(WORK, 'apps/phone/node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: join(WORK, 'apps/phone'), stdio: ['ignore', 'pipe', 'pipe'],
});
let viteLog = '';
vite.stdout.on('data', (b) => { viteLog += b; });
vite.stderr.on('data', (b) => { viteLog += b; });
const up = await new Promise((resolve) => {
  const t = setTimeout(() => resolve(false), 20000);
  const tick = () => {
    fetch(`http://127.0.0.1:${port}/`).then((r) => { if (r.ok) { clearTimeout(t); resolve(true); } else setTimeout(tick, 300); }).catch(() => setTimeout(tick, 300));
  };
  setTimeout(tick, 400);
});
const shotSh = '/private/tmp/claude-501/wave8/g/tools/shot.sh';
const phoneScenes = [
  ['phone-inbox', 'needs'],
  ['phone-chat', 'chat'],
  ['phone-approval', 'needs'],
  ['phone-settings', 'settings'],
];
if (!up) {
  for (const [scene] of phoneScenes) noteMissing(scene, `phone vite did not start: ${viteLog.slice(-400)}`);
} else {
  const hasPreview = existsSync(join(WORK, 'apps/phone/src/preview.ts'));
  for (const [scene, name] of phoneScenes) {
    if (!hasPreview) { noteMissing(scene, 'phone preview boot is not in this build'); continue; }
    for (const t of THEMES) {
      const file = join(OUT, `${prefix}-${scene}-${t}-390.png`);
      const url = `http://127.0.0.1:${port}/?preview=${name}&theme=${t}`;
      const r = spawn(shotSh, [url, file, '390', '844', t], { stdio: 'inherit' });
      const code = await new Promise((resolve) => r.on('exit', resolve));
      if (code !== 0) noteMissing(scene, `shot.sh exit ${code} for ${t}`);
      else { shot.push(file); console.log(file); }
    }
  }
}
try { vite.kill('SIGTERM'); } catch { /* already gone */ }
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({
  label: LABEL, prefix, sha, worktree: WORK, out: OUT, missing, shotCount: shot.length, at: new Date().toISOString(),
}, null, 2));
process.exit(0);
