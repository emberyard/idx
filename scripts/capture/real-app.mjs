#!/usr/bin/env node
// Full-window captures of the real IDX renderer (hidden scratch app, fake driver, isolated data dir).
//
//   node scripts/capture/real-app.mjs [outDir]
//
// Requires `pnpm -r --if-present build` first (renderer dist + desktop out + host).
// Never touches the user's IDX data, Keychain, or /Applications/IDX.app.
// Writes before/after style names: <scene>-<theme>-<width>.png
// Scenes: empty, one-chat, tools, approval, error, queued, bypass, running,
// plus settings pages, inbox, activity, projects, command palette, chat options,
// right panel (changes / files / browser), needs-you, sidebar scroll, long title,
// long message, and host-down. One scene failing is logged; the run still exits
// non-zero at the end.
// CAPTURE_SIZES="1280x800,1440x900" overrides the default window sizes.
import { spawnSync } from 'node:child_process';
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

  sess('chat-bypass', 'Bypass notice');
  msg('chat-bypass', 'bu', 'user', [{ type: 'text', text: 'Deploy the preview.' }]);
  msg('chat-bypass', 'bn', 'assistant', [{ type: 'notice', kind: 'info', title: 'Stop asking?', bypassOffer: { projectId: project.id, key: 'publish:preview', label: 'Publish or deploy', project: 'IDX chat' } }]);

  const day = new Date(now).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, in_total, out, cost_usd, cost_source, duration_ms, session_id, project_id)
    VALUES ('turn:act1', 'turn', ?, ?, 'claude', 'chat', 'opus', 'personal', 12000, 800, 0.42, 'cli', 94000, 'chat-one', ?)`).run(now, day, project.id);
  db.prepare(`INSERT INTO time_spans (id, kind, start_ts, end_ts, day, project_id, session_id, cli, basis)
    VALUES ('span-act1', 'agent', ?, ?, ?, ?, 'chat-one', 'claude', 'exact')`).run(now - 120_000, now - 20_000, day, project.id);

  const needs = [
    ['chat-need-a', 'Allow the deploy', 'git push origin HEAD'],
    ['chat-need-b', 'Rename the column', 'pnpm --dir apps/renderer test'],
    ['chat-need-c', 'Write the notes file', 'mkdir -p notes && printf "hi\\n" > notes/today.md'],
    ['chat-need-d', 'Open the preview', 'pnpm --dir apps/phone exec vite'],
  ];
  for (const [id, title, command] of needs) {
    sess(id, title, 'needs_you');
    msg(id, `${id}-u`, 'user', [{ type: 'text', text: title }]);
    msg(id, `${id}-a`, 'assistant', [{ type: 'text', text: 'Waiting for you.' }, { type: 'tool_use', id: `${id}-t`, name: 'Bash', input: { command, description: title } }]);
    db.prepare(`INSERT INTO permissions (id, session_id, tool, input, suggestions, resolved_as, ts, meta) VALUES (?, ?, 'Bash', ?, '[]', NULL, ?, NULL)`).run(`perm-${id}`, id, JSON.stringify({ command }), now);
    db.prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, 'permission', ?)`).run(id, project.id, now);
  }
  sess('chat-working', 'Still writing', 'working');
  msg('chat-working', 'wu', 'user', [{ type: 'text', text: 'Keep the sidebar list short.' }]);
  sess('chat-failed', 'Could not finish', 'error');
  msg('chat-failed', 'fu', 'user', [{ type: 'text', text: 'Try the build again.' }]);
  db.prepare(`UPDATE sessions SET last_error = ? WHERE id = 'chat-failed'`).run('The build stopped. Send a message to start it again.');
  db.prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES ('chat-failed', ?, 'error', ?)`).run(project.id, now);
  sess('chat-done', 'Notes saved', 'done');
  msg('chat-done', 'du', 'user', [{ type: 'text', text: 'Save the notes.' }]);
  msg('chat-done', 'da', 'assistant', [{ type: 'text', text: 'Saved notes/today.md.' }]);
  db.prepare(`INSERT INTO attention (session_id, project_id, kind, since) VALUES ('chat-done', ?, 'done', ?)`).run(project.id, now);

  for (let i = 1; i <= 22; i += 1) {
    sess(`chat-side-${i}`, `Sidebar chat ${String(i).padStart(2, '0')}`);
    msg(`chat-side-${i}`, `su-${i}`, 'user', [{ type: 'text', text: `Note ${i} for the sidebar list.` }]);
  }
  const longTitle = 'Rename the quiet column in the sidebar and keep the tests that pin the title even when the name is far too long for one row';
  sess('chat-long-title', longTitle);
  msg('chat-long-title', 'ltu', 'user', [{ type: 'text', text: 'Use the long name.' }]);
  const longBody = `The notes stay in the page. ${'Leave the tests that pin the title and do not fold this paragraph. '.repeat(40)}`;
  sess('chat-long-msg', 'Very long message');
  msg('chat-long-msg', 'lmu', 'user', [{ type: 'text', text: longBody }]);
  msg('chat-long-msg', 'lma', 'assistant', [{ type: 'text', text: longBody }]);

  mkdirSync(join(project.path, 'notes'), { recursive: true });
  writeFileSync(join(project.path, 'notes', 'today.md'), '# Today\n\nThe files panel lists this note.\n');
  writeFileSync(join(project.path, 'README.md'), '# IDX chat\n');
  spawnSync('git', ['init'], { cwd: project.path, stdio: 'ignore' });
  spawnSync('git', ['add', 'README.md'], { cwd: project.path, stdio: 'ignore' });
  spawnSync('git', ['-c', 'user.email=capture@example.com', '-c', 'user.name=Capture', 'commit', '-m', 'notes'], { cwd: project.path, stdio: 'ignore' });
  writeFileSync(join(project.path, 'README.md'), '# IDX chat\n\nA changed line for the Changes panel.\n');

  db.close();

  run = await launch(DIR, PORTS, { IDX_FAKE_HOLD_STEPS: '12' });
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(400);

  const openChat = async (title) => {
    // Needs you chats are [data-needs-row], not [data-chat-row] (they leave the project list).
    // A long sidebar only paints the newest rows, so a missing row is opened from the store.
    const ok = await M.eval(`(() => {
      const title = ${JSON.stringify(title)};
      const hit = (b) => (b.innerText ?? '').includes(title) || (b.getAttribute('aria-label') ?? '').includes(title);
      const b = [...document.querySelectorAll('[data-chat-row] button, [data-needs-row] button')].find(hit);
      if (b) { b.click(); return 'row'; }
      const t = window.__idxTest;
      const session = t && Object.values(t.getState().sessions).find((s) => s.title === title);
      if (!session) return 'missing';
      t.setState({ view: 'chat' });
      t.actions.selectSession(session.projectId, session.id);
      return 'store';
    })()`);
    if (ok === 'missing') throw new Error(`chat not in the sidebar: ${title}`);
    await sleep(700);
  };
  const theme = (t) => M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  const failures = [];
  const shotScene = async (scene, prepare) => {
    try {
      await prepare();
      for (const [w, h] of SIZES) {
        await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
        await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        for (const t of THEMES) {
          await theme(t);
          await M.eval(`document.querySelectorAll('[data-toast-region] button[aria-label="Dismiss"]').forEach((b) => b.click())`);
          await sleep(250);
          const file = join(OUT, `after-${scene}-${t}-${w}.png`);
          await M.shot(file);
          console.log(file);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push({ scene, message });
      console.error(`scene failed ${scene}: ${message}`);
    }
  };
  const resetChrome = () => M.eval(`(() => {
    const t = window.__idxTest;
    if (!t) return 'no-hook';
    t.setState({ view: 'chat', paletteOpen: false, rightPanel: { open: false, tab: 'files' } });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return 'ok';
  })()`);
  const scenes = [
    ['empty', 'Empty chat'],
    ['one-chat', 'One reply'],
    ['tools', 'Tool run'],
    ['approval', 'Approval waiting'],
    ['error', 'Stopped chat'],
    ['queued', 'Queued message'],
    ['bypass', 'Bypass notice'],
    ['running', 'Running now'],
  ];

  const only = (process.env.CAPTURE_SCENES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const [scene, title] of scenes) {
    if (only.length > 0 && !only.includes(scene)) continue;
    await shotScene(scene, async () => {
    await resetChrome();
    if (scene !== 'running') await openChat(title);
    if (scene === 'queued') {
      // Dev builds expose the store. A host restart never keeps a queued row, so the shot plants the real bubble.
      await M.eval(`(() => { const t = window.__idxTest; if (!t) return 'no-hook'; const id = 'chat-queued'; t.setState((s) => ({ messages: { ...s.messages, [id]: [...(s.messages[id] ?? []), { id: 'out-1', sessionId: id, role: 'user', ts: Date.now(), queued: true, queuedAs: 'next', heldBy: 'cli', parts: [{ type: 'text', text: 'Still waiting · next' }] }] } })); return 'ok'; })()`);
      await sleep(300);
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
      await host.call('session.send', { id: chat.id, input: { text: '!hold Rewrite the quiet column and leave the tests that pin the title.' } });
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
      // The driver only holds on a !hold prompt. The picture shows the sentence, not the fixture prefix.
      await M.eval(`(() => { const t = window.__idxTest; if (!t) return; const id = ${JSON.stringify(chat.id)}; t.setState((s) => ({ messages: { ...s.messages, [id]: (s.messages[id] ?? []).map((m) => { const text = (m.parts ?? []).find((p) => p.type === 'text')?.text ?? ''; if (m.role !== 'user' || !String(text).startsWith('!hold')) return m; return { ...m, parts: m.parts.map((p) => p.type === 'text' ? { ...p, text: 'Rewrite the quiet column and leave the tests that pin the title.' } : p) }; }) } })); })()`);
      await M.eval(`document.querySelector('[data-transcript-scroller]')?.scrollTo(0, 1e9)`);
      await sleep(300);
    }
    });
  }

  const SETTINGS = ['general', 'notifications', 'appearance', 'shortcuts', 'profiles', 'connections', 'phone', 'rules', 'permissions', 'data', 'labs', 'diagnostics', 'about'];
  for (const section of SETTINGS) {
    await shotScene(`settings-${section}`, async () => {
      const opened = await M.eval(`(() => {
        const t = window.__idxTest;
        if (!t?.actions?.openSettings) return 'no-hook';
        t.actions.openSettings(${JSON.stringify(section)});
        return 'ok';
      })()`);
      if (opened !== 'ok') throw new Error(String(opened));
      await until(`settings ${section}`, () => M.eval(`!!document.querySelector('[data-settings-dialog]')`), 8000);
      await sleep(400);
    });
  }

  await shotScene('inbox', async () => {
    await M.eval(`window.__idxTest.actions.openHome()`);
    await until('inbox rows', () => M.eval(`document.querySelectorAll('[data-testid="inbox-row"], [data-testid="inbox-working-row"], [data-testid="inbox-done-row"]').length >= 2`), 8000);
    await sleep(300);
  });
  await shotScene('activity', async () => {
    await M.eval(`window.__idxTest.actions.openActivity()`);
    await until('activity', () => M.eval(`!!document.querySelector('[data-testid="activity-headline"], [data-testid="activity-cost-empty"], [data-testid="activity-time-empty"], [data-testid="activity-ledger-off"]')`), 8000);
    await sleep(400);
  });
  await shotScene('projects', async () => {
    await host.call('project.createSandbox', { asProject: true, name: 'Notes' }).catch(() => null);
    await host.call('project.createSandbox', { asProject: true, name: 'Site copy' }).catch(() => null);
    await M.eval(`window.__idxTest.actions.openProjects()`);
    await until('projects', () => M.eval(`(document.body.innerText || '').includes('IDX chat')`), 8000);
    await sleep(400);
  });
  await shotScene('command-palette', async () => {
    await resetChrome();
    await openChat('One reply');
    await M.eval(`window.__idxTest.setState({ paletteOpen: true })`);
    await until('palette', () => M.eval(`!!document.querySelector('[data-testid="palette-list"]')`), 5000);
    await sleep(250);
  });
  await shotScene('chat-options', async () => {
    await resetChrome();
    await openChat('One reply');
    const clicked = await M.eval(`(() => { const b = document.querySelector('[data-testid="chat-settings-chip"]'); b?.click(); return !!b; })()`);
    if (!clicked) throw new Error('chat settings chip missing');
    await until('chat options', () => M.eval(`!!document.querySelector('[data-testid="chat-settings-popover"]')`), 5000);
    await sleep(200);
  });
  for (const [scene, tab, label] of [['panel-files', 'files', 'Files'], ['panel-changes', 'diff', 'Changes'], ['panel-browser', 'browser', 'Browser']]) {
    await shotScene(scene, async () => {
      await resetChrome();
      await openChat('One reply');
      await M.eval(`window.__idxTest.setState({ view: 'chat', rightPanel: { open: true, tab: ${JSON.stringify(tab)} } })`);
      await until(label, () => M.eval(`!![...document.querySelectorAll('[role="tab"]')].find((el) => (el.textContent || '').includes(${JSON.stringify(label)}))`), 8000);
      await sleep(500);
    });
  }
  await shotScene('needs-you', async () => {
    await resetChrome();
    await M.eval(`document.querySelector('[data-testid="nav-inbox"]')?.click()`);
    await sleep(200);
    await resetChrome();
    await until('needs you', () => M.eval(`document.querySelectorAll('[data-needs-row]').length >= 3`), 8000);
    await sleep(200);
  });
  await shotScene('sidebar-scroll', async () => {
    await resetChrome();
    await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((el) => (el.innerText || '').startsWith('Show all')); b?.click(); })()`);
    await sleep(400);
    await M.eval(`(() => { const el = document.querySelector('nav[aria-label="Sidebar"] .overflow-y-auto'); if (!el) throw new Error('sidebar scroller missing'); el.scrollTop = el.scrollHeight; return el.scrollTop; })()`);
    await sleep(300);
  });
  await shotScene('long-title', async () => {
    await resetChrome();
    await openChat(longTitle);
  });
  await shotScene('long-message', async () => {
    await resetChrome();
    await openChat('Very long message');
    await sleep(200);
  });
  await shotScene('host-down', async () => {
    await M.eval(`window.__idxTest.setState({ connection: 'closed', boot: { status: 'error', error: 'The host is not running.' } })`);
    await until('host down', () => M.eval(`(document.body.innerText || '').includes('host')`), 5000);
    await sleep(300);
  });

  const captured = [
    ...scenes.map((s) => s[0]),
    ...SETTINGS.map((s) => `settings-${s}`),
    'inbox', 'activity', 'projects', 'command-palette', 'chat-options',
    'panel-files', 'panel-changes', 'panel-browser', 'needs-you', 'sidebar-scroll', 'long-title', 'long-message', 'host-down',
  ];
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ out: OUT, data: DIR, scenes: captured, failures, sizes: SIZES, themes: THEMES }, null, 2));
  console.log(`done ${OUT}`);
  if (failures.length) {
    console.error(`${failures.length} scene(s) failed`);
    process.exitCode = 1;
  }
} finally {
  if (run) await Promise.race([run.close(), sleep(8000)]);
}
process.exit(process.exitCode ?? 0);
