#!/usr/bin/env node
// Home live check (IDX-727): run before a release that touches Home, its lists or where a window lands, after `pnpm build`.
//
//   node scripts/live/home-check.mjs [outDir]      (pnpm live:home; run it as scripts/live/live-lock.sh home pnpm live:home)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Seeds two projects (one active,
// one a 200-day-old git repo with an uncommitted edit), old chats in the database (quoted asks, a ticket label, a PR label), then live states
// in the window (one chat waiting on an approval, one working, one finished and unread). Checks:
//   1. a main window with nothing in front lands on Home; the sidebar and ⌘K offer Home;
//   2. the five sections (IDX-955: no Needs you section since #737) in their fixed order, each chat in its one section, the recap line quoted, the old folder under Unsaved work,
//      the ticket under My tickets; no amber on Home;
//   3. rows never move under the pointer: while it is on the page a chat keeps its section (a new reply, a chat that starts needing you)
//      and no row above it grows; after the pointer leaves, each chat takes its place (newest reply at the top, the waiting chat in Needs you);
//   4. a row opens its chat;
//   5. the layout audit is clean at 1440x900, 3840x2160 and 720x600 (columns 2, 3 and 1), pictures to outDir.
// Exit 0 only when every check passes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT, CATS } from './layout-audit.mjs';
import { hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-home-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-home-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAT = { wait: u(1), work: u(2), unread: u(3), pr: u(4), back: u(5), older: u(6), late: u(7), long: u(8) };
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args, extra = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: { ...GENV, ...extra }, encoding: 'utf8' });
const age = (path, days) => { const t = new Date(Date.now() - days * D); const walk = (p) => { for (const e of readdirSync(p, { withFileTypes: true })) { if (e.name === '.git') continue; const f = join(p, e.name); if (e.isDirectory()) walk(f); utimesSync(f, t, t); } utimesSync(p, t, t); }; walk(path); };

async function seed() {
  const base = join(DIR, 'projects');
  const work = join(base, 'home-work');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'README.md'), '# Home work\n\nWhere the chats are.\n');
  const old = join(base, 'old-dirty');
  mkdirSync(old, { recursive: true });
  git(old, ['init', '-q', '-b', 'main']);
  writeFileSync(join(old, 'README.md'), '# Old dirty\n\nA folder nobody touched for months.\n');
  writeFileSync(join(old, 'a.txt'), 'one');
  const when = new Date(Date.now() - 200 * D).toISOString();
  git(old, ['add', '-A']);
  git(old, ['commit', '-q', '-m', 'first'], { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when });
  writeFileSync(join(old, 'a.txt'), 'two'); // uncommitted, and no remote: work that exists only here
  age(old, 200);
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const pid = (await host.call('project.create', { path: work, name: 'home-work' })).id;
  const oldId = (await host.call('project.create', { path: old, name: 'old-dirty' })).id;
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, last, labels) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, last_activity_at, pinned, preview, labels)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', ?, ?, ?, ?, ?, 0, ?, ?)`).run(id, pid, title, `prov-${id.slice(-3)}`, last - H, last, last, last, title, labels ? JSON.stringify(labels) : null);
  let m = 0;
  const msg = (sid, role, text, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`seed-${++m}`, sid, role, JSON.stringify([{ type: 'text', text }]), ts);
  const chat = (id, title, last, labels, asks = [`${title} first ask`]) => { sess(id, title, last, labels); asks.forEach((a, i) => msg(id, 'user', a, last - (asks.length - i) * 1000)); msg(id, 'assistant', 'Done.', last); };
  chat(CHAT.wait, 'Waits for approval', now - 30 * MIN);
  chat(CHAT.work, 'Running the tests', now - MIN); // recent: the Observer calls a working chat silent for 10 min Stuck (Needs you)
  chat(CHAT.unread, 'Finished, not read', now - 40 * MIN);
  chat(CHAT.pr, 'Opened a pull request', now - 2 * H, { pr: 4242 });
  chat(CHAT.back, 'Chat labels', now - 5 * H, { ticket: 'IDX-702' }, ['Build the IDX-702 chat labels', 'now add them to the tab strip']);
  chat(CHAT.older, 'Older chat', now - 2 * D);
  chat(CHAT.late, 'A reply that lands later', now - 3 * D);
  chat(CHAT.long, `${'Averyveryverylongchattitlewithoutanyspaces'.repeat(4)} and more words after it`, now - 4 * D, { ticket: 'IDX-9999' });
  db.close();
  return { pid, oldId };
}

const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
const sectionRows = (C) => C.eval(`Object.fromEntries([...document.querySelectorAll('[data-home-section]')].map((s) => [s.dataset.homeSection, [...s.querySelectorAll('[data-home-row], [data-home-unsaved], [data-home-ticket]')].map((r) => r.dataset.homeRow ?? r.dataset.homeUnsaved ?? r.dataset.homeTicket)]))`);
/** A picture for review; best effort (a loaded Mac can take over a minute for a 4K capture), never a check. */
async function shot(C, name) {
  try { const r = await Promise.race([C.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }).catch(() => null), sleep(30000).then(() => null)]); if (r) writeFileSync(join(OUT, `${name}.jpg`), Buffer.from(r.data, 'base64')); else log('picture skipped (slow capture):', name); } catch (e) { log('picture skipped:', name, String(e).slice(0, 120)); }
}
async function audit(C) {
  await C.eval(AUDIT);
  const r = await C.eval('JSON.stringify({ vw: innerWidth, vh: innerHeight, out: window.__la() })').then(JSON.parse);
  const counts = Object.fromEntries(CATS.map((c) => [c, r.out[c].length]));
  const examples = Object.fromEntries(CATS.filter((c) => r.out[c].length).map((c) => [c, [...new Set(r.out[c])].slice(0, 3)]));
  return { vw: r.vw, vh: r.vh, total: CATS.reduce((n, c) => n + counts[c], 0), counts, examples };
}

try {
  const { pid, oldId } = await seed();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const setSize = async ([w, h]) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(800); };
  await setSize([1440, 900]);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await sleep(1200);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);

  // ---------- 1. lands on Home ----------
  const landed = await until('home page', () => T(C, `return document.querySelector('[data-home-page]') && s.getState().view === 'home' ? true : null`), 20000).catch(() => false);
  check('1 a main window with nothing in front lands on Home', landed === true, await T(C, `return s.getState().view`));
  const nav = await C.eval(`(() => { const b = [...document.querySelectorAll('nav[aria-label=Sidebar] button')].find((x) => x.innerText.trim().startsWith('Home')); return b ? b.getAttribute('aria-current') : 'missing'; })()`);
  check('1 the sidebar has Home, marked current', nav === 'true', nav);
  await T(C, `s.actions.setPaletteOpen(true); return 1`);
  const pal = await until('palette Home', () => C.eval(`[...document.querySelectorAll('[role=option]')].some((o) => /^Home\\b/.test(o.innerText.trim())) || null`), 6000).catch(() => false);
  check('1 ⌘K offers Home', pal === true);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await T(C, `s.actions.setPaletteOpen(false); return 1`);
  await openAllProjects(C);
  await T(C, `s.actions.openHome(); return 1`);

  // ---------- 2. sections and rows ----------
  // Live states (what a running CLI would cause): one waits on an approval, one works, one finished and is unread.
  // Applied again until it sticks: the window's own session reload (Home loads every project's chats) can land after the first write.
  const live = () => T(C, `const st = s.getState(); const w = ${JSON.stringify(CHAT.wait)}, k = ${JSON.stringify(CHAT.work)}, d = ${JSON.stringify(CHAT.unread)}, p = ${JSON.stringify(pid)};
    const att = st.attention.filter((a) => !((a.sessionId === w && a.kind === 'permission') || (a.sessionId === d && a.kind === 'done')));
    s.setState({ sessions: { ...st.sessions, [w]: { ...st.sessions[w], status: 'needs_you' }, [k]: { ...st.sessions[k], status: 'working' } },
      attention: [...att, { sessionId: w, projectId: p, kind: 'permission', since: Date.now() - 60000, summary: 'Run pnpm test?' }, { sessionId: d, projectId: p, kind: 'done', since: Date.now() - 40 * 60000 }] }); return 1`);
  const rows = await until('rows', async () => { await live(); await sleep(300); const r = await sectionRows(C); return r.unsaved?.length && r.pickUp?.length && r.working?.length ? r : null; }, 60000, 1500).catch(async () => sectionRows(C));
  const order = await C.eval(`[...document.querySelectorAll('[data-home-section]')].map((s) => s.dataset.homeSection)`);
  // IDX-955: #737 removed Home's Needs you list (the sidebar has it once): five sections now.
  check('2 five sections in the fixed order, no Needs you section (1440: two columns, left first)', JSON.stringify(order) === JSON.stringify(['review', 'working', 'pickUp', 'unsaved', 'tickets']), order);
  // IDX-955: #737: a chat waiting on you is not repeated on Home (the sidebar's Needs you holds it).
  check('2 the chat waiting on an approval is on no Home row (the sidebar holds it)', !Object.values(rows).flat().includes(CHAT.wait), rows);
  check('2 Working holds the working chat only', JSON.stringify(rows.working) === JSON.stringify([CHAT.work]), rows.working);
  check('2 Ready for review: the unread reply, then the chat that named a PR', JSON.stringify(rows.review) === JSON.stringify([CHAT.unread, CHAT.pr]), rows.review);
  check('2 Recent chats: the other chats, last touched first', JSON.stringify(rows.pickUp) === JSON.stringify([CHAT.back, CHAT.older, CHAT.late, CHAT.long]), rows.pickUp);
  check('2 Unsaved work in old folders: the 200-day-old folder with an uncommitted edit (not the active project)', JSON.stringify(rows.unsaved) === JSON.stringify([oldId]), rows.unsaved);
  check('2 My tickets: the tickets the chats name', JSON.stringify(rows.tickets) === JSON.stringify(['IDX-702', 'IDX-9999']), rows.tickets);
  const recap = await until('recap line', () => C.eval(`(() => { const t = document.querySelector('[data-home-row="${CHAT.back}"]')?.innerText ?? ''; return /You asked: now add them to the tab strip/.test(t) ? t : null; })()`), 15000).catch(() => null);
  check('2 a Pick up row quotes the last ask (recap, no model)', !!recap, recap);
  const amber = await C.eval(`(() => { const page = document.querySelector('[data-home-page]'); const loud = [...page.querySelectorAll('.bg-attn-needs, .bg-attn-error, .text-attn-needs-foreground, .text-attn-error-foreground')]; return { n: loud.length, outside: loud.filter((e) => !e.closest('[data-home-section=needsYou]')).length }; })()`);
  check('2 no amber on Home (Needs you lives in the sidebar)', amber.n === 0, amber); // IDX-955: #737
  await shot(C, 'home-1440');

  // ---------- 3. rows never move under the pointer ----------
  const boxes = () => C.eval(`Object.fromEntries([...document.querySelectorAll('[data-home-section]')].map((s) => [s.dataset.homeSection, Math.round(s.getBoundingClientRect().top) + ':' + Math.round(s.getBoundingClientRect().height) + ':' + s.querySelectorAll('li').length]))`);
  const boxesBefore = await boxes();
  const box = await C.eval(`(() => { const r = document.querySelector('[data-home-row="${CHAT.pr}"]').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + 8) }; })()`);
  await C.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await sleep(300);
  await T(C, `const st = s.getState(); s.setState({ attention: [...st.attention, { sessionId: ${JSON.stringify(CHAT.late)}, projectId: ${JSON.stringify(pid)}, kind: 'done', since: Date.now() }] }); return 1`);
  await sleep(600);
  const heldAll = await sectionRows(C);
  const held = heldAll.review;
  const prStill = await C.eval(`(() => { const r = document.querySelector('[data-home-row="${CHAT.pr}"]').getBoundingClientRect(); return Math.round(r.top + 8); })()`);
  check('3 with the pointer on the page a chat that gets a new reply stays in Pick up; Ready for review and the row under the pointer do not move', JSON.stringify(held) === JSON.stringify([CHAT.unread, CHAT.pr]) && heldAll.pickUp.includes(CHAT.late) && prStill === box.y, { held, pickUp: heldAll.pickUp, before: box.y, after: prStill, boxesBefore, boxesAfter: await boxes() });
  // A chat that changes section above the pointer stays where it was until the pointer leaves (the working chat now needs you).
  // IDX-955: #736: a chat still marked working with a question item is not waiting on you; it starts needing you when its status turns too.
  await T(C, `const st = s.getState(); s.setState({ sessions: { ...st.sessions, ${JSON.stringify(CHAT.work)}: { ...st.sessions[${JSON.stringify(CHAT.work)}], status: 'needs_you' } }, attention: [...st.attention, { sessionId: ${JSON.stringify(CHAT.work)}, projectId: ${JSON.stringify(pid)}, kind: 'question', since: Date.now(), summary: 'Which one?' }] }); return 1`);
  await sleep(600);
  const cross = await sectionRows(C);
  const prCross = await C.eval(`Math.round(document.querySelector('[data-home-row="${CHAT.pr}"]').getBoundingClientRect().top + 8)`);
  check('3 with the pointer on the page a chat that starts needing you stays under Working; nothing above the pointer grows', JSON.stringify(cross.working) === JSON.stringify([CHAT.work]) && prCross === box.y, { needsYou: cross.needsYou, working: cross.working, before: box.y, after: prCross });
  // Leave the page: the pointer goes to the sidebar (its own hold does not touch Home).
  await C.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 40, y: 860 });
  const sorted = await until('resorted after leaving', async () => { const r = (await sectionRows(C)).review; return r[0] === CHAT.late ? r : null; }, 12000).catch(async () => (await sectionRows(C)).review);
  const crossAfter = await until('needs you after leaving', async () => { const r = await sectionRows(C); return !(r.working ?? []).includes(CHAT.work) ? r : null; }, 12000).catch(async () => sectionRows(C));
  // IDX-955: #737: it leaves Working and, being a Needs you chat, is on no Home row (the sidebar shows it).
  check('3 after the pointer leaves, that chat leaves Working and is on no Home row (it needs you: the sidebar holds it)', (crossAfter.working ?? []).length === 0 && !Object.values(crossAfter).flat().includes(CHAT.work), crossAfter);
  check('3 after the pointer leaves, the newest reply takes its place at the top', JSON.stringify(sorted) === JSON.stringify([CHAT.late, CHAT.unread, CHAT.pr]), sorted);

  // ---------- 5. layout at 1440, 3840 and narrow ----------
  for (const [size, want] of [[[1440, 900], (n) => n === 2], [[3840, 2160], (n) => n >= 2], [[720, 600], (n) => n === 1]]) {
    await setSize(size);
    await sleep(500);
    const cols = await C.eval(`Number(document.querySelector('[data-home-columns]')?.dataset.homeColumns ?? 0)`);
    const a = await audit(C);
    check(`5 ${size.join('x')}: ${cols} column(s), layout clean`, want(cols) && a.total === 0, { cols, window: `${a.vw}x${a.vh}`, counts: a.total ? a.counts : undefined, examples: a.total ? a.examples : undefined });
    await shot(C, `home-${size[0]}`);
  }
  await setSize([1440, 900]);

  // ---------- 4. a row opens its chat ----------
  await C.eval(`document.querySelector('[data-home-row="${CHAT.back}"]')?.click()`);
  const opened = await until('chat opened', () => T(C, `const st = s.getState(); return st.view === 'chat' && st.activeSessionByProject[${JSON.stringify(pid)}] === ${JSON.stringify(CHAT.back)} || null`), 10000).catch(() => false);
  check('4 a Pick up row opens its chat', opened === true, await T(C, `const st = s.getState(); return { view: st.view, active: st.activeSessionByProject }`));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'home-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
