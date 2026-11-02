#!/usr/bin/env node
// IDX-755 UI consistency audit capture. Hidden scratch IDX Dev only (fake driver, scratch data dir and HOME, CDP).
//
//   pnpm --dir . build && node scripts/live/consistency-audit.mjs [outDir]
//
// Seeds one project and four chats (working with sub-agents and background jobs, waiting on an approval, done,
// a stopped background job), a weekly usage reading and one paired phone. Visits Home, the project sidebar, each
// chat state, Details, every Settings section, Usage, Diagnostics, the time page and the command bar at 1440 and
// 3840, and writes a jpeg plus the visible text for each. IDX-755 adds the agreement check at the end: the same fact must
// read the same on every surface (one running count for the working chat in the sidebar, the chat and Details; one clock
// in the header, none on the Worked row; the host's measured and phone result times equal the header). Exit 0 when every
// visit wrote a dump AND the numbers agree; exit 1 lists each disagreement. It does not judge other copy;
// docs/design/consistency-audit-2026-11-01.md is the reading of these dumps. NOT RUN in the session that wrote the check.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, log, openProject, rendererFor, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-consistency-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-consistency-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer', 'phone']);
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAT = { work: u(1), wait: u(2), done: u(3), stop: u(4) };
const SIZES = [[1440, 900], [3840, 2160]];
const HASH = 'a'.repeat(64);
let run;
const visits = [];
const texts = {};
const problems = [];

const now = Date.now();
const MIN = 60_000;
const H = 60 * MIN;

function seedDb(projectId) {
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const cols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
  const base = ['id', 'project_id', 'profile_id', 'kind', 'title', 'status', 'provider_session_id', 'created_at', 'updated_at', 'last_event_at'];
  for (const extra of ['last_activity_at', 'pinned', 'preview', 'permission_mode', 'archived']) if (cols.has(extra)) base.push(extra);
  const ins = db.prepare(`INSERT INTO sessions (${base.join(', ')}) VALUES (${base.map(() => '?').join(', ')})`);
  const sess = (id, title, status, mode) => {
    const row = {
      id, project_id: projectId, profile_id: 'personal', kind: 'claude', title, status,
      provider_session_id: `prov-${id.slice(-3)}`, created_at: now - 5 * H, updated_at: now, last_event_at: now,
      last_activity_at: now, pinned: 0, preview: title, permission_mode: mode, archived: 0,
    };
    ins.run(...base.map((c) => row[c]));
  };
  sess(CHAT.work, 'Consistency working chat', 'working', 'bypass');
  sess(CHAT.wait, 'Consistency approval chat', 'needs_you', 'bypass');
  sess(CHAT.done, 'Consistency finished chat', 'idle', 'ask');
  sess(CHAT.stop, 'Consistency stopped job', 'idle', 'accept-edits');
  let m = 0;
  const msg = (sid, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`seed-${++m}`, sid, role, JSON.stringify(parts), ts);
  const usage = (ms, steps, input, output) => [
    { type: 'worked', durationMs: ms, toolCount: steps },
    { type: 'usage', inputTokens: input, outputTokens: output, durationMs: Math.round(ms * 0.77), costUsd: 0.42, totalCostUsd: 1.8, totalTokens: input + output, calls: 3, lastInputTokens: 180_000 },
  ];
  // Header sums every turn; the closed row shows the last turn only. The clocks are meant to disagree.
  msg(CHAT.work, 'user', [{ type: 'text', text: 'Keep going on the consistency pass.' }], now - 4 * H);
  msg(CHAT.work, 'assistant', [{ type: 'text', text: 'First pass is in.' }], now - 4 * H + 1000);
  msg(CHAT.work, 'system', usage(53 * MIN, 4, 90_000, 2_000), now - 3 * H);
  msg(CHAT.work, 'user', [{ type: 'text', text: 'Now check the clocks.' }], now - (3 * H + 3 * MIN));
  msg(CHAT.work, 'assistant', [{ type: 'tool_use', id: 'toolu_old', name: 'Bash', input: { command: 'pnpm test', description: 'Run the suite' } }], now - 3 * H);
  msg(CHAT.work, 'user', [{ type: 'tool_result', id: 'toolu_old', output: 'ok', isError: false }], now - (3 * H + 2 * MIN));
  msg(CHAT.work, 'system', usage(3 * H + 3 * MIN, 2, 220_000, 4_000), now - (3 * H + MIN));
  msg(CHAT.work, 'user', [{ type: 'text', text: 'And leave the jobs running.' }], now - 2 * MIN);
  msg(CHAT.work, 'assistant', [
    { type: 'tool_use', id: 'toolu_live', name: 'Bash', input: { command: 'pnpm test --watch', description: 'Watch the suite' } },
    { type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { description: 'Read the sidebar copy', subagent_type: 'Explore' } },
    { type: 'tool_use', id: 'toolu_job', name: 'Bash', input: { command: 'pnpm dev', description: 'Dev server' } },
  ], now - 82_000);
  const task = (id, tool, type, description, status, extra = {}) => ({
    type: 'task', taskId: id, toolUseId: tool, taskType: type, description, status, background: true, startedAt: now - 90_000, ...extra,
  });
  msg(CHAT.work, 'system', [task('job-dev', 'toolu_job', 'local_bash', 'Dev server', 'running', { summary: 'ready on 5173' })], now - 70_000);
  msg(CHAT.work, 'system', [task('job-agent', 'toolu_agent', 'local_agent', 'Read the sidebar copy', 'running', { subagentType: 'Explore', summary: 'comparing labels' })], now - 80_000);
  msg(CHAT.work, 'system', [task('job-tail', 'toolu_tail', 'monitor', 'Tail the log', 'running', { summary: 'line 40' })], now - 60_000);
  msg(CHAT.wait, 'user', [{ type: 'text', text: 'Run the release check.' }], now - 10 * MIN);
  msg(CHAT.wait, 'assistant', [{ type: 'text', text: 'I need a go-ahead to run pnpm test.' }], now - 9 * MIN);
  msg(CHAT.done, 'user', [{ type: 'text', text: 'Write the note.' }], now - 2 * H);
  msg(CHAT.done, 'assistant', [{ type: 'text', text: 'Done. The note is in the folder.' }], now - 2 * H + 1000);
  msg(CHAT.done, 'system', usage(6 * MIN, 1, 12_000, 800), now - 2 * H + 2000);
  msg(CHAT.stop, 'user', [{ type: 'text', text: 'Start a long copy.' }], now - 30 * MIN);
  msg(CHAT.stop, 'assistant', [{ type: 'tool_use', id: 'toolu_stop', name: 'Bash', input: { command: 'rsync a b', description: 'Copy the archive' } }], now - 29 * MIN);
  msg(CHAT.stop, 'system', [task('job-stopped', 'toolu_stop', 'local_bash', 'Copy the archive', 'stopped', { endedAt: now - 5 * MIN, summary: 'stopped', error: 'Background task stopped' })], now - 5 * MIN);
  db.prepare('INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)').run(CHAT.wait, projectId, 'permission', now - 8 * MIN);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    'phone:config', JSON.stringify({ enabled: true, lan: false, port: PORTS.phone }),
  );
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    'phone:devices', JSON.stringify([{ id: u(9), name: 'Audit phone', tokenHash: HASH, pairedAt: now - H, lastSeenAt: now - MIN }]),
  );
  db.close();
  mkdirSync(join(DIR, 'data', 'accounts'), { recursive: true });
  writeFileSync(join(DIR, 'data', 'accounts', 'account-meta.json'), JSON.stringify({
    personal: { usage: { accountId: 'personal', current: 'seven_day', status: 'allowed_warning', windows: [
      { id: 'five_hour', percent: 96, status: 'allowed_warning', resetsAt: now + 3 * H },
      { id: 'seven_day', percent: 93, status: 'allowed_warning', resetsAt: now + 2 * 24 * H },
    ], updatedAt: now } },
  }));
}

async function shot(C, name) {
  const text = await C.eval(`document.body ? document.body.innerText : ''`);
  writeFileSync(join(OUT, `${name}.txt`), text);
  try {
    const r = await Promise.race([
      C.send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }).catch(() => null),
      sleep(25000).then(() => null),
    ]);
    if (r?.data) writeFileSync(join(OUT, `${name}.jpg`), Buffer.from(r.data, 'base64'));
    else log('picture skipped', name);
  } catch (e) { log('picture skipped', name, String(e).slice(0, 100)); }
  texts[name] = text;
  visits.push({ name, chars: text.length });
  log('visit', name, text.length);
}


// IDX-755: the same fact reads the same everywhere. The seeded working chat has exactly three things running in the background
// (a dev server, a log monitor and the "Read the sidebar copy" sub-agent), a finished turn of 53 min and one of 3 h 3 min, then an
// open turn; the finished chat has one 6 min turn.
const SEEDED_RUNNING = 3;
const CLOCK = /\b(Worked|Working for) ((?:\d+h )?\d+m(?: \d+s)?|\d+s)\b/g;
const fail = (msg) => { problems.push(msg); log('DISAGREE', msg); };

function runningNumbers(text) {
  return [...text.matchAll(/(\d+) running\b/g)].map((m) => Number(m[1]));
}

function agree(measuredMs, resultMs) {
  for (const size of SIZES) {
    const tag = String(size[0]);
    // The chat list row itself no longer prints a running count. The fold under the row still does when it is on screen.
    // The chat and Details always say it; the sidebar must match when the fold is in the dump.
    for (const name of ['sidebar', 'chat-working', 'details']) {
      const text = texts[`${name}-${tag}`] ?? '';
      const found = runningNumbers(text);
      if (name !== 'sidebar' && found.length === 0) fail(`${name}-${tag}: no "N running" count on screen`);
      for (const n of found) if (n !== SEEDED_RUNNING) fail(`${name}-${tag}: says ${n} running, the chat has ${SEEDED_RUNNING}`);
    }
    for (const name of Object.keys(texts).filter((k) => k.endsWith(`-${tag}`) && k.startsWith('chat-'))) {
      const text = texts[name];
      for (const old of [/\d+ jobs? in the background/, /\d+ sub-agents? running/, /\d+ background jobs? running/, /Worked for \d/, /Working for [^\n]* · \d+ steps?/, /Needs your OK/]) {
        if (old.test(text)) fail(`${name}: old wording still on screen (${old})`);
      }
    }
    // One clock per chat: the header value, once, never a second duration for the same chat.
    const work = texts[`chat-working-${tag}`] ?? '';
    const clocks = new Set([...(work.matchAll(CLOCK))].map((m) => m[2]));
    if (clocks.size > 1) fail(`chat-working-${tag}: ${clocks.size} different chat times on screen (${[...clocks].join(', ')})`);
    const thread = texts[`thread-${tag}`] ?? '';
    const workers = ['Read the sidebar copy', 'Dev server', 'Tail the log'];
    for (const name of workers) {
      const n = thread.split(name).length - 1;
      if (n > 1) fail(`chat-working-${tag}: "${name}" is listed ${n} times in the thread`);
      if (n === 0) fail(`chat-working-${tag}: "${name}" is missing from Background work`);
    }
    for (const line of work.split('\n')) {
      if (/Approaching your/i.test(line) && /\d+\s*%/.test(line)) fail(`chat-working-${tag}: the approaching line repeats a percent (${line.trim().slice(0, 120)})`);
    }
    const done = texts[`chat-done-${tag}`] ?? '';
    const doneClocks = [...done.matchAll(CLOCK)].map((m) => m[2]);
    if (doneClocks.length === 0) fail(`chat-done-${tag}: no chat time on screen`);
    for (const c of doneClocks) if (c !== '6m 0s') fail(`chat-done-${tag}: shows ${c}, the chat's one turn took 6m 0s`);
  }
  // The host's own figures (the recap and the phone read them) equal the header: 6 min.
  if (measuredMs !== 6 * MIN) fail(`session.measured says ${measuredMs} ms, the header says 6m 0s`);
  if (resultMs !== 6 * MIN) fail(`session.result (phone) says ${resultMs} ms, the header says 6m 0s`);
}

async function main() {
  const project = join(DIR, 'projects', 'audit');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'README.md'), '# Audit\n');
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '1' });
  const host = await hostRpc(DIR);
  await until('host', () => host.call('host.ping', {}).then(() => true), 20000);
  const pid = (await host.call('project.create', { path: project, name: 'Audit project' })).id;
  host.close();
  await run.close();
  run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  seedDb(pid);
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '1' });
  const first = await until('window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval('!!window.__idxTest'), 30000);
  await sleep(800);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  const setSize = async ([w, h]) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await sleep(500);
  };
  const paint = async (sid) => C.eval(`(() => { const s = window.__idxTest; const st = s.getState(); const id = ${JSON.stringify(sid)};
    const sess = st.sessions[id]; if (!sess) return 'missing';
    const patch = { sessions: { ...st.sessions } };
    if (id === ${JSON.stringify(CHAT.work)}) {
      patch.sessions[id] = { ...sess, status: 'working', permissionMode: 'bypass' };
      patch.liveUsage = { ...st.liveUsage, [id]: { inputTokens: 432500, outputTokens: 1300 } };
      patch.activity = { ...st.activity, [id]: { at: Date.now() - 68000 } };
    }
    if (id === ${JSON.stringify(CHAT.wait)}) {
      patch.sessions[id] = { ...sess, status: 'needs_you', permissionMode: 'bypass' };
      patch.attention = [...st.attention.filter((a) => a.sessionId !== id), { sessionId: id, projectId: ${JSON.stringify(pid)}, kind: 'permission', since: Date.now() - 8 * 60000, summary: 'Run pnpm test?' }];
      patch.permissions = { ...st.permissions, [id]: [{ id: 'perm-audit', sessionId: id, tool: 'Bash', input: { command: 'pnpm test' }, ts: Date.now() - 8 * 60000, title: 'Run pnpm test?', description: 'Run the test suite' }] };
    }
    s.setState(patch);
    return 'ok';
  })()`);

  for (const size of SIZES) {
    const tag = String(size[0]);
    await setSize(size);
    await C.eval(`window.__idxTest.actions.openHome()`);
    await until('home', () => C.eval(`document.querySelector('[data-home-page]') ? true : null`), 15000).catch(() => null);
    await shot(C, `home-${tag}`);
    await openProject(C, pid);
    await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(pid)})`);
    await until('project in front', () => C.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(pid)} ? true : null`), 20000).catch(() => null);
    await until('chats listed', () => C.eval(`document.body.innerText.includes('3 sub-agents') || document.body.innerText.includes('Consistency working chat') ? true : null`), 20000).catch(() => null);
    await C.eval(`[...document.querySelectorAll('button')].find((b) => /sub-agent/.test(b.innerText))?.click()`).catch(() => null);
    await sleep(300);
    await shot(C, `sidebar-${tag}`);
    await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Not now$/.test(b.innerText.trim()))?.click()`);
    await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.work)})`);
    await until('work chat', () => C.eval(`document.body.innerText.includes('Keep going on the consistency') ? true : null`), 20000).catch(() => null);
    await paint(CHAT.work);
    await sleep(500);
    await C.eval(`document.querySelector('[data-bg-toggle]')?.click()`);
    await sleep(200);
    await shot(C, `chat-working-${tag}`);
    // Names in the thread only. The sidebar fold is a second surface for the same count, not a second row in the chat.
    texts[`thread-${tag}`] = await C.eval(`(() => {
      const bits = [];
      for (const el of document.querySelectorAll('[data-testid="background-work"], [data-subagent], [data-tool-step]')) {
        if (el.closest('[data-sidebar-section]')) continue;
        bits.push(el.innerText);
      }
      return bits.join('\\n');
    })()`);
    await C.eval(`window.__idxTest.actions.openPanel('details')`);
    await sleep(400);
    await shot(C, `details-${tag}`);
    await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.wait)})`);
    await paint(CHAT.wait);
    await sleep(500);
    await shot(C, `chat-approval-${tag}`);
    await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.done)})`);
    await sleep(400);
    await shot(C, `chat-done-${tag}`);
    await C.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.stop)})`);
    await sleep(400);
    await shot(C, `chat-stopped-${tag}`);
    await C.eval(`window.__idxTest.actions.openSettings('general')`);
    await until('settings', () => C.eval(`document.querySelector('nav[aria-label=Settings]') ? true : null`), 10000);
    const tabs = await C.eval(`(() => {
      const nav = [...document.querySelectorAll('nav[aria-label=Settings] button')].map((b) => b.innerText.trim()).filter((t) => t && t !== 'Back to chats');
      return nav;
    })()`);
    for (const label of tabs) {
      await C.eval(`([...document.querySelectorAll('nav[aria-label=Settings] button')].find((b) => b.innerText.trim() === ${JSON.stringify(label)}))?.click()`);
      await sleep(350);
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const inner = await C.eval(`[...document.querySelectorAll('[data-settings-layout] [role=tab]')].map((b) => b.innerText.trim()).filter(Boolean)`);
      await shot(C, `settings-${slug}-${tag}`);
      for (const tab of inner) {
        await C.eval(`([...document.querySelectorAll('[data-settings-layout] [role=tab]')].find((b) => b.innerText.trim() === ${JSON.stringify(tab)}))?.click()`);
        await sleep(300);
        await shot(C, `settings-${slug}-${tab.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${tag}`);
      }
    }
    for (const section of ['phone', 'usage', 'diagnostics', 'time', 'labs', 'shortcuts', 'archive', 'connections']) {
      await C.eval(`window.__idxTest.actions.openSettings(${JSON.stringify(section)})`);
      await sleep(400);
      await shot(C, `settings-${section}-${tag}`);
    }
    await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
    await sleep(300);
    await shot(C, `command-bar-${tag}`);
    await C.eval(`window.__idxTest.actions.setPaletteOpen(false)`);
  }
  const rpc = await hostRpc(DIR);
  const measured = await rpc.call('session.measured', { id: CHAT.done }).catch(() => null);
  const result = await rpc.call('session.result', { id: CHAT.done }).catch(() => null);
  rpc.close();
  agree(measured?.ms ?? null, result?.workedMs ?? null);
  writeFileSync(join(OUT, 'index.json'), JSON.stringify({ out: OUT, visits, problems }, null, 2));
  log(`wrote ${visits.length} dumps to ${OUT}; ${problems.length} disagreement(s)`);
  if (problems.length > 0) process.exitCode = 1;
}

try {
  await main();
} finally {
  if (run) await run.close();
}
