#!/usr/bin/env node
// IDX-1593 QA sweep: look at every screen under different amounts of data, and keep pictures.
//
//   node scripts/live/explore-sweep.mjs <empty|tiny|normal|heavy> [outDir]      (pnpm live:explore <cond> [outDir])
//
// Hidden scratch IDX Dev (fake CLIs behind the real drivers, scratch data dir and HOME, CDP only; never the user's data or screen).
// It seeds one data condition, then for each screen at 2576x1449 and 1280x800 (dark): waits for it, times how long it took to show,
// runs the layout audit (layout-audit.mjs), saves a picture, and opens every menu button and tab on that screen once more (one picture
// each). Nothing here is a pass/fail gate: it writes explore-<cond>.json (scenes, timings, audit counts, picture names) for a person to read.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT, CATS } from './layout-audit.mjs';
import * as nav from './nav.mjs';
import { seedHeavy } from './heavy-seed.mjs';
import { ROOT, hostRpc, launch, log, rendererFor, skipIntro, sleep, until, livePorts, openAllProjects } from './lib.mjs';

const COND = process.argv[2] ?? 'normal';
if (!['empty', 'tiny', 'normal', 'heavy'].includes(COND)) { console.error('condition: empty | tiny | normal | heavy'); process.exit(2); }
const OUT = process.argv[3] ?? mkdtempSync(join(tmpdir(), `idx-explore-${COND}-`));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-explore-scratch-')));
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
for (const [name, src] of [['claude', 'fake-claude-perm.mjs'], ['gemini', 'fake-gemini-acp.mjs']]) {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
}
writeFileSync(join(DIR, 'fake-claude.jsonl'), '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20' };
const PORTS = await livePorts(['cdp', 'inspector']);
const SIZES = [[2576, 1449], [1280, 800]];
const LONG = 'Averyveryverylongnamewithoutanyspacesatall'.repeat(5); // 205 characters
const WORDS = ['billing', 'auth', 'search', 'mobile', 'docs', 'infra', 'onboarding', 'payments', 'reports', 'sync', 'admin', 'api'];
const HEAVY_TITLES = [LONG, 'محادثة طويلة جدا '.repeat(8), '日本語のとても長いチャットのタイトル'.repeat(3), '🚀🎉🔥'.repeat(20), 'Fix the flaky test in the billing worker', 'Why does the sidebar jump when a chat finishes?', 'Plan: migrate the settings store', 'x'.repeat(90)];
const N = { empty: { projects: 0, chats: 0 }, tiny: { projects: 1, chats: 1 }, normal: { projects: 6, chats: 40 }, heavy: { projects: 60, chats: 3000 } }[COND];

const scenes = []; // { name, size, ms, counts, shot, notes }
const timings = [];
let run; let host; let M; let first;

try {
  // 1. first start: create the projects over the host (so every row is the real shape), then stop
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const projects = [];
  const mk = (name, extra) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'README.md'), `# ${name}\n`); extra?.(path); return path; };
  for (let i = 0; i < N.projects; i++) {
    let name = `${WORDS[i % WORDS.length]}-${i}`;
    let extra;
    if (COND === 'heavy' || COND === 'normal') {
      if (i === 1) name = LONG.slice(0, 120);
      if (i === 2) name = 'rtl-مشروع-طويل-جدا-بدون-مسافات';
      if (i === 3) name = '日本語のとても長いプロジェクト名前';
      if (i === 4) name = 'emoji-🚀🚀🚀🚀🚀-project';
      if (i === 0) extra = (p) => { for (const r of ['api', 'web', 'tools/cli']) { mkdirSync(join(p, r), { recursive: true }); execFileSync('git', ['init', '-q', join(p, r)]); } }; // several nested repos
      if (i === 5) extra = (p) => { execFileSync('git', ['init', '-q', p]); }; // a plain repo
      // every other project is not a git repo
    }
    const path = mk(name, extra);
    const p = await host.call('project.create', { path });
    projects.push({ id: p.id, path, name });
  }
  host.close(); host = undefined;
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // 2. seed the database
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all();
  const insert = (table, row) => {
    const have = cols(table);
    const names = have.map((c) => c.name).filter((n) => n in row);
    db.prepare(`INSERT OR REPLACE INTO ${table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...names.map((n) => (typeof row[n] === 'object' && row[n] !== null ? JSON.stringify(row[n]) : row[n])));
  };
  const now = Date.now();
  let ts = now - 3_600_000;
  const msg = (sid, id, role, parts) => insert('messages', { id, session_id: sid, role, parts, ts: ts++ });
  const sess = (id, projectId, title, extra = {}) => insert('sessions', { id, project_id: projectId, profile_id: 'personal', kind: 'claude', title, status: 'idle', created_at: now - 86_400_000, updated_at: now - 60_000, last_event_at: now - 1000, pinned: 0, archived: 0, ...extra });
  const chatIds = [];
  db.exec('BEGIN');
  if (N.chats > 0 && COND !== 'heavy') {
    const target = projects[Math.min(projects.length - 1, 0)] ?? null;
    for (let i = 0; i < N.chats; i++) {
      const p = projects[i % projects.length];
      const id = `00000000-0000-4000-8000-${String(100000 + i).padStart(12, '0')}`;
      const title = COND === 'tiny' ? 'Only chat' : (i < 40 ? HEAVY_TITLES[i % HEAVY_TITLES.length] : `${WORDS[i % WORDS.length]} task ${i}: ${['fix', 'add', 'refactor', 'explain', 'review'][i % 5]} ${WORDS[(i * 7) % WORDS.length]}`);
      sess(id, p.id, title, { created_at: now - (i + 1) * 40_000, updated_at: now - (i + 1) * 30_000, last_event_at: now - (i + 1) * 30_000, pinned: i < 3 ? 1 : 0, status: i === 5 ? 'error' : 'idle', last_error: i === 5 ? 'The agent stopped: 429 rate limited' : null });
      chatIds.push(id);
      if (i < 12 || COND === 'tiny') {
        msg(id, `${id}-u`, 'user', [{ type: 'text', text: `Please ${title}` }]);
        msg(id, `${id}-a`, 'assistant', [{ type: 'text', text: `Done. I changed **${i + 2} files**.\n\n\`\`\`ts\nexport const n = ${i};\n\`\`\`` }]);
      }
    }
  }
  // IDX-1593: the heavy set is one shared module with real stored messages (the old one had none, and the empty-chat clean-up archived 2,981 of 3,000 chats at start)
  let BIG = chatIds[0];
  if (COND === 'heavy') { const h = seedHeavy(db, { projects, dir: DIR, now, titles: (i) => (i < 40 ? HEAVY_TITLES[i % HEAVY_TITLES.length] : `${WORDS[i % WORDS.length]} task ${i}: ${['fix', 'add', 'refactor', 'explain', 'review'][i % 5]} ${WORDS[(i * 7) % WORDS.length]}`) }); chatIds.push(...h.chatIds); BIG = h.bigId; }
  if (COND === 'normal') {
    // a 500-message chat with tool calls and long text
    const count = 80;
    for (let k = 0; k < count; k++) {
      if (k % 2 === 0) msg(BIG, `big-u-${k}`, 'user', [{ type: 'text', text: `Step ${k}: ${k % 10 === 0 ? 'x'.repeat(260) : 'please continue with the next change'}` }]);
      else if (k % 5 === 1) msg(BIG, `big-a-${k}`, 'assistant', [{ type: 'tool_use', id: `t${k}`, name: 'Bash', input: { command: `pnpm test --filter pkg-${k}` } }, { type: 'tool_result', id: `t${k}`, output: Array.from({ length: 30 }, (_, i) => `line ${i} ok`).join('\n'), isError: k % 15 === 1 }]);
      else msg(BIG, `big-a-${k}`, 'assistant', [{ type: 'text', text: `Update ${k}: ` + 'The change is made and the tests that cover it pass. '.repeat(k % 7 + 1) + (k % 11 === 3 ? '\n\n| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |' : '') }]);
    }
    // 120 background jobs and 40 helpers under one chat
    const JOBS = COND === 'heavy' ? 120 : 6; const HELP = COND === 'heavy' ? 40 : 3;
    for (let j = 0; j < JOBS; j++) insert('background_jobs', { id: `job-${j}`, session_id: BIG, message_id: `big-a-${(j * 2 + 1) % 400}`, pid: 900000 + j, command: j % 9 === 0 ? `node scripts/${'very-long-script-name-'.repeat(8)}.mjs --watch` : `pnpm dev --filter app-${j}`, cwd: projects[0]?.path ?? '/', started_at: now - j * 60_000, status: j % 7 === 0 ? 'stopped' : 'ended', ended_at: now - j * 30_000, end_reason: 'exit 0', last_output: `ready in ${j} ms` });
    for (let h = 0; h < HELP; h++) {
      const cid = `00000000-0000-4000-8000-${String(900000 + h).padStart(12, '0')}`;
      sess(cid, projects[0].id, `Helper ${h}: ${h % 4 === 0 ? LONG.slice(0, 80) : 'check the migration notes'}`, { status: h % 6 === 0 ? 'working' : 'idle' });
      msg(cid, `${cid}-a`, 'assistant', [{ type: 'text', text: 'Looked at it; nothing to change.' }]);
      insert('orch_children', { child_id: `child-${h}`, main_id: BIG, session_id: cid, task: `Check item ${h}: ${'a long task description '.repeat(h % 5 + 1)}`, cli: 'claude', profile_id: 'personal', created_at: now - h * 90_000, started_at: now - h * 90_000, finished_at: h % 6 === 0 ? null : now - h * 60_000, stopped: 0, result_json: h % 6 === 0 ? null : JSON.stringify({ summary: 'ok' }) });
    }
    // work items (300 in the heavy case) with owner chats; a Team Lead (master chat) for the first project with 25 workers
    const ITEMS = COND === 'heavy' ? 300 : 12;
    for (let w = 0; w < ITEMS; w++) {
      insert('work_items', { id: `wi-${w}`, project_id: projects[w % Math.min(projects.length, 6)].id, title: w % 17 === 0 ? LONG.slice(0, 150) : `Work item ${w}: ${WORDS[w % WORDS.length]} ${['bug', 'feature', 'cleanup'][w % 3]}`, closed: w % 4 === 0 ? 1 : 0, priority: ['high', 'normal', 'low'][w % 3], priority_by: 'person', ticket: w % 3 === 0 ? `IDX-${1000 + w}` : null, created_at: now - w * 120_000, updated_at: now - w * 60_000, closed_at: w % 4 === 0 ? now - w * 30_000 : null, created_by: 'person' });
      if (w < chatIds.length - 1) insert('work_item_chats', { work_item_id: `wi-${w}`, session_id: chatIds[w + 1], role: 'owner', added_at: now - w * 60_000 });
    }
    const lead = `00000000-0000-4000-8000-${String(800000).padStart(12, '0')}`;
    sess(lead, projects[0].id, 'Team Lead', { status: 'idle' });
    insert('master_chats', { project_id: projects[0].id, session_id: lead, created_at: now - 3_600_000 });
    const WORKERS = COND === 'heavy' ? 25 : 4;
    for (let k = 0; k < WORKERS; k++) {
      const cid = `00000000-0000-4000-8000-${String(700000 + k).padStart(12, '0')}`;
      sess(cid, projects[0].id, `Worker ${k}: ${k % 5 === 0 ? LONG.slice(0, 90) : 'implement part ' + k}`, { status: k % 8 === 0 ? 'working' : k % 8 === 1 ? 'needs_you' : 'idle' });
      insert('orch_children', { child_id: `worker-${k}`, main_id: lead, session_id: cid, task: `Worker task ${k}`, cli: 'claude', profile_id: 'personal', created_at: now - k * 80_000, started_at: now - k * 80_000, finished_at: k % 8 === 0 ? null : now - k * 40_000, stopped: 0, result_json: null });
    }
    // a chat in a worktree copy with a very long branch name
    const copyChat = chatIds[3] ?? chatIds[0];
    insert('chat_copies', { session_id: copyChat, project_id: projects[0].id, path: join(DIR, 'projects', 'copy', 'very-long-copy-folder-name'.repeat(3)), branch: 'feature/IDX-1593-' + 'very-long-branch-name-that-goes-on-'.repeat(5) });
  }
  db.exec('COMMIT');
  db.close();

  // 3. start again with the data, make the live chats (a waiting approval, a waiting question, a failed one)
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
  M = await rendererFor(PORTS, first.id);
  await skipIntro(M).catch(() => undefined);
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await until('ready', () => M.eval(`!!window.__idxTest`), 30000);
  if (N.projects) await openAllProjects(M).catch(() => undefined);
  const live = {};
  if (projects[0]) {
    for (const [key, text] of [['approval', '!sudo'], ['question', '!ask'], ['questionDraft', '!askdraft']]) {
      try { const c = await host.call('session.create', { projectId: projects[0].id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' }); await host.call('session.send', { id: c.id, input: { text } }); live[key] = c.id; } catch (e) { log('live chat', key, String(e.message).slice(0, 120)); }
    }
  }
  await sleep(800); await sleep(800); await sleep(800);
  const setSize = async ([w, h]) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(700); };
  await M.eval(AUDIT);
  const audit = async () => {
    await M.eval(AUDIT);
    const r = await M.eval('JSON.stringify(window.__la())').then(JSON.parse);
    const counts = Object.fromEntries(CATS.map((c) => [c, r[c].length]));
    const examples = Object.fromEntries(CATS.filter((c) => r[c].length).map((c) => [c, [...new Set(r[c])].slice(0, 3)]));
    return { counts, examples };
  };
  const shot = async (file) => {
    const r = await M.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    writeFileSync(join(OUT, file), Buffer.from(r.data, 'base64'));
    return file;
  };
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const dupText = () => M.eval(`(() => { /* the same visible words on two controls in one row of chrome */ const seen = new Map(); for (const b of document.querySelectorAll('header button, [data-chat-header] button, [role=toolbar] button')) { const r = b.getBoundingClientRect(); if (!r.width) continue; const t = (b.getAttribute('aria-label') || b.innerText || '').trim().toLowerCase(); if (!t) continue; seen.set(t, (seen.get(t) ?? 0) + 1); } return [...seen].filter(([, n]) => n > 1).map(([t, n]) => t + ' x' + n); })()`);
  const noName = () => M.eval(`[...document.querySelectorAll('button, [role=tab], [role=menuitem], a[href]')].filter((b) => { const r = b.getBoundingClientRect(); const s = getComputedStyle(b); if (!r.width || s.visibility === 'hidden') return false; return !((b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText || b.getAttribute('aria-labelledby') || '').trim()); }).slice(0, 5).map((b) => b.outerHTML.slice(0, 110))`);
  const scene = async (name, open, { menus = true } = {}) => {
    for (const size of SIZES) {
      await setSize(size);
      const t0 = Date.now();
      let err = null;
      try { await open(); } catch (e) { err = String(e.message).slice(0, 200); }
      // time to show: the scene's own wait ends when its marker is on screen; add a frame
      await M.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const ms = Date.now() - t0;
      await sleep(500);
      const a = await audit();
      const rec = { name, size: `${size[0]}x${size[1]}`, ms, err, counts: a.counts, examples: a.examples, dup: await dupText().catch(() => []), noName: await noName().catch(() => []), shot: null, menuShots: [] };
      rec.shot = await shot(`${COND}__${slug(name)}__${size[0]}.jpg`);
      if (menus && !err) {
        // open each menu / listbox trigger and each tab once (bounded)
        const trig = await M.eval(`[...document.querySelectorAll('[aria-haspopup=menu], [aria-haspopup=listbox], [role=tab]:not([aria-selected=true])')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; }).slice(0, 10).map((b, i) => { b.setAttribute('data-qa-i', String(i)); return (b.getAttribute('aria-label') || b.innerText || b.getAttribute('data-testid') || 'control').trim().slice(0, 40); })`).catch(() => []);
        for (let i = 0; i < trig.length; i++) {
          try {
            await M.eval(`document.querySelector('[data-qa-i="${i}"]')?.click()`);
            await sleep(450);
            const ma = await audit();
            const f = await shot(`${COND}__${slug(name)}__${size[0]}__open-${i}-${slug(trig[i])}.jpg`);
            rec.menuShots.push({ trigger: trig[i], shot: f, counts: ma.counts, examples: ma.examples });
            await M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
            await sleep(250);
          } catch (e) { rec.menuShots.push({ trigger: trig[i], err: String(e.message).slice(0, 120) }); }
        }
        await M.eval(`document.querySelectorAll('[data-qa-i]').forEach((b) => b.removeAttribute('data-qa-i'))`).catch(() => undefined);
      }
      scenes.push(rec);
      timings.push({ name, size: rec.size, ms });
      log(`${COND} ${name} ${rec.size} ${ms}ms viol=${CATS.reduce((n, c) => n + a.counts[c], 0)} menus=${rec.menuShots.length}${err ? ' ERR ' + err : ''}`);
      if (COND === 'heavy' || COND === 'normal') writeFileSync(join(OUT, `explore-${COND}.json`), JSON.stringify({ cond: COND, scenes }, null, 1));
    }
  };
  const waitFor = (sel, ms = 8000) => until(sel, () => M.eval(`!!document.querySelector(${JSON.stringify(sel)})`), ms).catch(() => undefined);
  const first_chat = chatIds[0];

  // --- screens
  await scene('home', async () => { await M.eval(`window.__idxTest.actions.openHome()`); await waitFor('[data-home-page]'); });
  await scene('inbox', async () => { await M.eval(`document.querySelector('[data-testid=nav-inbox]')?.click()`); await sleep(400); });
  await scene('projects', async () => { await M.eval(`window.__idxTest.actions.openProjects()`); await waitFor('[data-projects-page]'); });
  await scene('all chats', async () => { await M.eval(`window.__idxTest.actions.openAllChats()`); await sleep(300); await waitFor('[data-all-chats-page], [data-testid=all-chats-page]', 4000); });
  await scene('all chats work view', async () => { await M.eval(`(() => { const t = [...document.querySelectorAll('[role=tab], button')].find((b) => /^Work$/.test((b.innerText || '').trim())); t?.click(); })()`); await sleep(500); }, { menus: false });
  await scene('activity', async () => { await M.eval(`window.__idxTest.actions.openActivity()`); await sleep(500); });
  await scene('memory', async () => { await M.eval(`window.__idxTest.actions.openMemory()`); await sleep(500); });
  await scene('new chat', async () => { await nav.newChat(M, projects[0]?.id ?? null); });
  await scene('new chat typed text', async () => { await M.eval(`(() => { const t = document.querySelector('[data-composer] textarea, textarea'); t?.focus(); document.execCommand('insertText', false, 'Draft with text typed in, ' + 'long '.repeat(40)); })()`); await sleep(300); });
  await scene('sidebar palette', async () => { await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`); await sleep(600); }, { menus: false });
  await M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  if (first_chat) {
    await scene('chat', async () => { await nav.chat(M, first_chat); });
    for (const [pane, label] of [['files', 'Files'], ['browser', 'Browser'], ['diff', 'Changes'], ['terminal', 'Shell'], ['info', 'Details'], ['agents', 'Agents'], ['work', 'Work']]) {
      await scene(`chat + ${label} panel`, async () => { await nav.pane(M, pane).catch(async () => undefined); await sleep(500); });
    }
    // the Details tabs: Work, Outputs, Usage, Context, Tools
    await nav.pane(M, 'info').catch(() => undefined);
    for (const tab of ['Work', 'Outputs', 'Usage', 'Context', 'Tools']) {
      await scene(`details tab ${tab}`, async () => { await M.eval(`[...document.querySelectorAll('[role=tab]')].find((b) => new RegExp('^${tab}', 'i').test((b.innerText || b.getAttribute('aria-label') || '').trim()))?.click()`); await sleep(500); }, { menus: false });
    }
    await nav.closePanes(M).catch(() => undefined);
    if (COND === 'heavy' || COND === 'normal') {
      await scene('chat with 500 messages, scrolled to the top', async () => { await M.eval(`(() => { const l = document.querySelector('[role=log]'); const s = [...document.querySelectorAll('*')].find((e) => l && e.contains(l) && e.scrollHeight > e.clientHeight + 50) ?? l; if (s) s.scrollTop = 0; })()`); await sleep(500); }, { menus: false });
      await scene('chat typed text while idle', async () => { await M.eval(`(() => { const t = document.querySelector('[data-composer] textarea, textarea'); t?.focus(); document.execCommand('insertText', false, 'Typed text ' + 'more '.repeat(60)); })()`); await sleep(300); });
    }
    // states on a seeded chat: working, needs you, error (store only, the same marks the host would send)
    await scene('chat in an error state', async () => { await nav.chat(M, chatIds[5] ?? first_chat); });
  }
  for (const [key, label] of [['approval', 'approval waiting'], ['question', 'question waiting'], ['questionDraft', 'question with long drafts']]) {
    if (live[key]) await scene(`chat ${label}`, async () => { await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(first.id)}, ${JSON.stringify(live[key])})`); await sleep(800); await sleep(700); });
  }
  if (COND === 'heavy' && projects[0]) {
    await scene('Team Lead chat (25 workers)', async () => { await nav.chat(M, `00000000-0000-4000-8000-${String(800000).padStart(12, '0')}`).catch(() => undefined); await sleep(500); });
    await scene('worktree chat (long branch)', async () => { await nav.chat(M, chatIds[3]); });
  }
  // settings
  for (const page of ['general', 'profiles', 'appearance', 'permissions', 'phone', 'about', 'diagnostics']) {
    await scene(`settings ${page}`, async () => { await nav.settings(M, page, { section: page === 'about' ? 'about' : page }).catch(() => undefined); await sleep(400); }, { menus: false });
  }
  await nav.leaveSettings(M).catch(() => undefined);
  // sidebar: both sides of the Chats | Projects switch
  await scene('sidebar projects side', async () => { await M.eval(`document.querySelector('[data-testid=sidebar-switch-projects]')?.click()`); await sleep(500); }, { menus: false });
  await scene('sidebar chats side', async () => { await M.eval(`document.querySelector('[data-testid=sidebar-switch-chats]')?.click()`); await sleep(500); }, { menus: false });
} catch (err) {
  console.error('explore ended early:', String(err?.stack ?? err).slice(0, 800));
  if (run) log('app output tail:', run.output().slice(-1200));
  scenes.push({ name: 'RUN ENDED EARLY', err: String(err?.message ?? err).slice(0, 400) });
} finally {
  writeFileSync(join(OUT, `explore-${COND}.json`), JSON.stringify({ cond: COND, n: N, scenes, timings }, null, 1));
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close();
}
log(`explore ${COND}: ${scenes.length} scenes, pictures in ${OUT}`);
process.exit(0);
