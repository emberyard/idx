#!/usr/bin/env node
// Inbox live check (IDX-727 Home, rebuilt as the Inbox by IDX-1163): run before a release that touches the Inbox, its lists or where a window lands, after `pnpm build`.
//
//   node scripts/live/home-check.mjs [outDir]      (pnpm live:home; run it as scripts/live/live-lock.sh home pnpm live:home)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Seeds two projects (one active,
// one a 200-day-old git repo with an uncommitted edit), old chats in the database (quoted asks, a ticket label, a PR label), then live states
// in the window (one chat waiting on an approval, one working, one finished and unread). Checks:
//   1. a main window lands on the Inbox (`data-home-page`, view home); ⌘K offers it;
//   2. three groups in a fixed order: the waiting chat is under Needs you (with its Deny and Allow in that order), the working chat under Working,
//      the old folder under the closed Unsaved work fold, the ticket under My tickets;
//   3. rows never move under the pointer: while it is on the page a chat that starts needing you joins the END of Needs you and the row under
//      the pointer does not move;
//   4. a row opens its chat;
//   5. the layout audit is clean at 1440x900, 3840x2160 and 720x600. IDX-1163 keeps the Inbox as one column at every width. Pictures to outDir.
// Exit 0 only when every check passes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT, CATS } from './layout-audit.mjs';
import { hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, skipIntro, sleep, until } from './lib.mjs';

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
/** A picture for review; best effort (a loaded Mac can take over a minute for a 4K capture), never a check. */
async function shot(C, name) {
  try { const r = await Promise.race([C.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }).catch(() => null), sleep(30000).then(() => null)]); if (r) writeFileSync(join(OUT, `${name}.jpg`), Buffer.from(r.data, 'base64')); else log('picture skipped (slow capture):', name); } catch (e) { log('picture skipped:', name, String(e).slice(0, 120)); }
}
async function audit(C) {
  await C.eval(AUDIT);
  const r = await C.eval('JSON.stringify({ vw: innerWidth, vh: innerHeight, out: window.__la() })').then(JSON.parse);
  // A hover grid stacks the age on the count and hides one with opacity-0. Those boxes coincide; only one is painted.
  const overlap = r.out.overlap.filter((line) => !line.includes('opacity-0'));
  const out = { ...r.out, overlap };
  const counts = Object.fromEntries(CATS.map((c) => [c, out[c].length]));
  const examples = Object.fromEntries(CATS.filter((c) => out[c].length).map((c) => [c, [...new Set(out[c])].slice(0, 3)]));
  return { vw: r.vw, vh: r.vh, total: CATS.reduce((n, c) => n + counts[c], 0), counts, examples };
}

try {
  const { pid, oldId } = await seed();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  const setSize = async ([w, h]) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
  };
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await skipIntro(C);

  // ---------- 1. lands on the Inbox ----------
  const landed = await until('inbox page', () => T(C, `return document.querySelector('[data-home-page]') && s.getState().view === 'home' ? true : null`), 20000).catch(() => false);
  check('1 a main window lands on the Inbox', landed === true, await T(C, `return s.getState().view`));
  await T(C, `s.actions.setPaletteOpen(true); return 1`);
  await until('palette open', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 6000);
  await C.eval(`document.querySelector('input[aria-label="Search projects, chats and commands"]').focus()`);
  await C.send('Input.insertText', { text: 'Home' });
  const pal = await until('palette Home', () => C.eval(`(() => { const rows = [...document.querySelectorAll('[role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim()); return rows.some((t) => /\\bHome\\b/.test(t)) ? rows : null; })()`), 6000).catch(() => null);
  check('1 ⌘K offers Home (IDX-1621: the page is called Home since IDX-1602)', Array.isArray(pal) && pal.some((t) => /\bHome\b/.test(t)), pal);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await T(C, `s.actions.setPaletteOpen(false); return 1`);
  await openAllProjects(C);
  await T(C, `s.actions.openHome(); return 1`);

  // ---------- 2. groups and rows ----------
  // Live states (what a running CLI would cause): one waits on an approval, one works, one finished and is unread.
  const live = () => T(C, `const st = s.getState(); const w = ${JSON.stringify(CHAT.wait)}, k = ${JSON.stringify(CHAT.work)}, d = ${JSON.stringify(CHAT.unread)}, p = ${JSON.stringify(pid)};
    const att = st.attention.filter((a) => !((a.sessionId === w && a.kind === 'permission') || (a.sessionId === d && a.kind === 'done')));
    const perm = { id: 'perm-live', sessionId: w, tool: 'Bash', input: { command: 'pnpm test' }, ts: Date.now() - 60000, risk: { level: 'caution', reason: 'Runs a script from the project' } };
    s.setState({ sessions: { ...st.sessions, [w]: { ...st.sessions[w], status: 'needs_you' }, [k]: { ...st.sessions[k], status: 'working' } }, permissions: { ...st.permissions, [w]: [perm] },
      attention: [...att, { sessionId: w, projectId: p, kind: 'permission', since: Date.now() - 60000, summary: 'Run pnpm test?' }, { sessionId: d, projectId: p, kind: 'done', since: Date.now() - 40 * 60000 }] }); return 1`);
  const rows = () => C.eval(`({ needs: [...document.querySelectorAll('[data-testid=home-needs-row]')].map((r) => r.dataset.session), working: [...document.querySelectorAll('[data-testid=inbox-working-row]')].map((r) => r.dataset.session), done: [...document.querySelectorAll('[data-testid=inbox-done-row]')].map((r) => r.dataset.session) })`);
  const got = await until('rows', async () => { await live(); await sleep(300); const r = await rows(); return r.needs.length && r.working.length ? r : null; }, 60000, 1500).catch(async () => rows());
  const order = await C.eval(`[...document.querySelectorAll('[data-testid^=inbox-col-]')].map((s) => s.dataset.testid.replace('inbox-col-', ''))`);
  check('2 three groups in the fixed order: Needs you, Working, Done today', JSON.stringify(order) === JSON.stringify(['needs', 'working', 'done']), order);
  check('2 Needs you holds the waiting chat only', JSON.stringify(got.needs) === JSON.stringify([CHAT.wait]), got.needs);
  check('2 Working holds the working chat only', JSON.stringify(got.working) === JSON.stringify([CHAT.work]), got.working);
  await C.eval(`document.querySelector('[data-testid=home-answer]')?.click()`);
  await until('answer card', () => C.eval(`!!document.querySelector('[data-testid=inbox-row] [data-testid=approval-deny]')`), 5000).catch(() => null);
  check('2 Answer opens the card: Deny before Allow', await C.eval(`(() => { const r = document.querySelector('[data-testid=inbox-row]'); const d = r?.querySelector('[data-testid=approval-deny]'); const a = r?.querySelector('[data-testid=approval-allow]'); return !!d && !!a && !!(d.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING); })()`));
  check('2 the counts line matches the groups', await C.eval(`/1 needs you · 1 working/.test(document.querySelector('[data-testid=inbox-counts]')?.innerText ?? '')`));
  await C.eval(`document.querySelector('[data-testid=home-link-unsaved]')?.click()`);
  await until('unsaved list', () => C.eval(`!!document.querySelector('[data-testid=inbox-unsaved-row]')`), 5000).catch(() => null);
  const unsavedRows = await C.eval(`[...document.querySelectorAll('[data-testid=inbox-unsaved-row]')].map((r) => r.dataset.project)`);
  await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until('dialog closed', () => C.eval(`!document.querySelector('[data-testid=inbox-unsaved-row]')`), 5000).catch(() => null);
  await C.eval(`document.querySelector('[data-testid=home-link-tickets]')?.click()`);
  await until('tickets list', () => C.eval(`!!document.querySelector('[data-testid=inbox-ticket-row]')`), 5000).catch(() => null);
  const folds = { unsaved: unsavedRows, tickets: await C.eval(`[...document.querySelectorAll('[data-testid=inbox-ticket-row]')].map((r) => r.dataset.ticket)`) };
  check('2 the 200-day-old folder with an uncommitted edit is under Unsaved work', JSON.stringify(folds.unsaved) === JSON.stringify([oldId]), folds.unsaved);
  check('2 My tickets: the tickets the chats name', JSON.stringify(folds.tickets) === JSON.stringify(['IDX-702', 'IDX-9999']), folds.tickets);
  // My tickets is a dialog too: close it, or its backdrop covers the page and check 3 rests the pointer on the backdrop, not on a row (ticket 1880).
  await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until('tickets dialog closed', () => C.eval(`!document.querySelector('[data-testid=inbox-ticket-row]')`), 5000);
  await shot(C, 'inbox-1440');

  // ---------- 3. rows never move under the pointer ----------
  const box = await C.eval(`(() => { const r = document.querySelector('[data-testid=home-needs-row]').getBoundingClientRect(); return { x: Math.round(r.left + 24), y: Math.round(r.top + 12) }; })()`);
  await C.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  const resting = await until('pointer on the row', () => C.eval(`!!document.elementFromPoint(${box.x}, ${box.y})?.closest('[data-testid=home-needs-row]') && document.querySelector('[data-testid=inbox-page]').matches(':hover') || null`), 5000).catch(() => false);
  check('3 the pointer rests on the first Needs you row', resting === true);
  // A NEWER chat starts needing you: it would sort first, but with the pointer on the page it joins the end.
  // IDX-1259 (#1265): the Inbox lists a project's waits NEWEST first (`orderByProjectNewest`), so the chat that starts later is the one that moves to the top once the pointer leaves.
  // IDX-1207 (IDX-1259): Needs you sorts by urgency first, then age, so the later request carries the SAME risk and command as the waiting one; only age differs.
  await T(C, `const st = s.getState(); const id = ${JSON.stringify(CHAT.back)}; const perm = { id: 'perm-older', sessionId: id, tool: 'Bash', input: { command: 'pnpm test' }, ts: Date.now() - 5000, risk: { level: 'caution', reason: 'Runs a script from the project' } };
    s.setState({ sessions: { ...st.sessions, [id]: { ...st.sessions[id], status: 'needs_you' } }, permissions: { ...st.permissions, [id]: [perm] }, attention: [...st.attention, { sessionId: id, projectId: ${JSON.stringify(pid)}, kind: 'permission', since: Date.now() - 5000 }] }); return 1`);
  await sleep(600);
  const held = await rows();
  const still = await C.eval(`Math.round(document.querySelector('[data-testid=home-needs-row]').getBoundingClientRect().top + 12)`);
  check('3 with the pointer on the page a chat that starts needing you joins the end and the row under the pointer does not move', JSON.stringify(held.needs) === JSON.stringify([CHAT.wait, CHAT.back]) && still === box.y, { held: held.needs, before: box.y, after: still });
  await C.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 40, y: 860 });
  const sorted = await until('resorted after leaving', async () => { const r = (await rows()).needs; return r[0] === CHAT.back ? r : null; }, 12000).catch(async () => (await rows()).needs);
  check('3 after the pointer leaves, the newest wait takes the top', JSON.stringify(sorted) === JSON.stringify([CHAT.back, CHAT.wait]), sorted);

  // ---------- 5. layout at 1440, 3840 and narrow ----------
  for (const size of [[1440, 900], [3840, 2160], [720, 600]]) {
    await setSize(size);
    await sleep(500);
    const cols = await C.eval(`Number(document.querySelector('[data-testid=inbox-columns]')?.dataset.columns ?? 0)`);
    const a = await audit(C);
    // setBounds cannot paint wider than the display (a 3840 request lands at the content width). IDX-1259: on a large window the Inbox may
    // put Needs you beside Working and Done (2 columns); at 1440 and narrower it is always one column.
    check(`5 ${size.join('x')}: ${cols} column(s), layout clean`, (cols === 1 || (cols === 2 && size[0] > 1440)) && a.total === 0 && (a.vw === size[0] || a.vw < size[0]), { cols, window: `${a.vw}x${a.vh}`, counts: a.total ? a.counts : undefined, examples: a.total ? a.examples : undefined });
    await shot(C, `inbox-${size[0]}`);
  }
  await setSize([1440, 900]);
  await C.send('Emulation.clearDeviceMetricsOverride').catch(() => null);

  // ---------- 4. a row opens its chat ----------
  await C.eval(`document.querySelector('[data-testid=inbox-working-row] [data-testid=home-open]')?.click()`);
  const opened = await until('chat opened', () => T(C, `const st = s.getState(); return st.view === 'chat' && st.activeSessionByProject[${JSON.stringify(pid)}] === ${JSON.stringify(CHAT.work)} || null`), 10000).catch(() => false);
  check('4 a Working row opens its chat', opened === true, await T(C, `const st = s.getState(); return { view: st.view, active: st.activeSessionByProject }`));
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
