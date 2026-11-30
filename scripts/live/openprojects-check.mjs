#!/usr/bin/env node
// Open-projects live check (IDX-415, IDX-421): run before a release that touches the sidebar, the project tabs, closing or drag-to-reorder.
//
//   scripts/live/live-lock.sh openprojects pnpm live:openprojects [outDir] [--shots]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen). Five projects:
//   - the sidebar lists exactly the projects open as tabs (same set, same order), never a project that is not open;
//   - closing a tab (the real x button) removes it from the sidebar at once, shows "Closed <name>" with Undo (8 s), and Undo puts it
//     back in its place; a project with a working chat asks once first (Keep open is the default) and then closes;
//   - a chat that needs you in a CLOSED project stays in Needs you and its row reopens the project and focuses the chat; a chat that
//     works in a closed project is listed under "Running in closed projects";
//   - drag-reorder is live. SIDEBAR (project rows, chat rows; ticket 421): calm. No neighbour gets a transform or transition, the dragged
//     row is lifted (opacity), ONE insertion line shows the landing place, nothing jumps at pick-up, a cancelled drag leaves nothing, and
//     the drop lands where the line was with no frame showing the old order. TAB STRIP: neighbours glide with the fast motion token (0 ms
//     under reduced motion), no layout shift at pick-up, a cancelled drag glides back, a drop is held until the new order renders (no
//     snap-then-reorder frame), and the drop lands where the gap was;
//   - pictures 5120x2880 and 1280 wide, both themes, at rest and MID-DRAG (--shots).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-openprojects-shots');
const SHOTS = args.includes('--shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-openprojects-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;

const NAMES = ['idx', 'website', 'notes', 'billing-service', 'docs'];
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function seed() {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of NAMES) {
    const path = join(DIR, 'projects', n);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'README.md'), '# hi\n');
    ids.push((await host.call('project.create', { path })).id);
  }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (n, projectId, title, ago) => { db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?, 0, NULL, NULL)`).run(sid(n), projectId, title, now - ago, now - ago, now - ago);
  // IDX-1433: an empty chat is archived by the start-up sweep ("auto-archived: empty chat"), so every seeded chat says one thing.
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m-${n}`, sid(n), 'user', JSON.stringify([{ type: 'text', text: title }]), now - ago); };
  ids.forEach((id, i) => { for (let k = 0; k < 6; k++) sess(i * 10 + k + 1, id, ['Fix the login redirect', 'Write the release notes', 'Plan the week', 'Draft the email', 'What changed here?', 'Review the diff'][k], (k + 1 + i) * 3_600_000); });
  db.close();
  return Object.fromEntries(NAMES.map((n, i) => [n, ids[i]]));
}

const open = async () => {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest && document.querySelectorAll('nav[aria-label=Sidebar]').length >= 1`), 30000);
  // ticket 616: the seeded chats carry old timestamps, so the Observer (514) would put a Watch list above the projects mid-drag and shift every row. This suite is about projects, so every rule is switched off.
  await C.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); localStorage.setItem('idx.prefs', JSON.stringify({ ...p, observerOff: ['stuck', 'failing', 'over', 'waiting'] })); location.reload(); })()`);
  await until('app after reload', () => C.eval(`!!window.__idxTest && document.querySelectorAll('nav[aria-label=Sidebar]').length >= 1`), 30000);
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  return { first, C };
};
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
// IDX-1259: the header draws no project tab strip, so there is no strip mode: the open projects are the sidebar rows (Other projects) plus the one in front,
// and `stripIds` (kept as a name for the many call sites) is the window's open projects in store order. `mode(C, 'side')` makes sure the sidebar is shown.
const mode = async (C, want) => {
  if (want !== 'side') return;
  const flipped = (await C.eval(`window.__idxTest.getState().sidebarOpen !== false`)) !== true;
  if (flipped) await C.eval(`window.__idxTest.setState({ sidebarOpen: true }); true`);
  await until('mode side', () => C.eval(`!!document.querySelector('[data-sidebar-section=other-projects]') || !!document.querySelector('[data-this-project]')`), 6000).catch(() => undefined);
  if (flipped) await sleep(700); // the sidebar glides in or out; measure only once it has settled
};
const stripIds = (C) => C.eval(`window.__idxTest.getState().windowProjectIds`);
const sideIds = async (C) => { await mode(C, 'side'); return C.eval(`[...document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]')].map((e) => e.getAttribute('data-project-row'))`); };
const frontId = (C) => T(C, `return s.getState().activeProjectId`);
const winIds = (C) => T(C, `return s.getState().windowProjectIds`);
const toasts = (C) => C.eval(`[...document.querySelectorAll('[role=status], [role=alert], [data-toast]')].map((e) => e.innerText).join(' | ')`);
const clickBtn = (C, sel, re) => C.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => new RegExp(${JSON.stringify(re)}, 'i').test((x.getAttribute('aria-label') || x.innerText || '').trim())); e?.click(); return !!e; })()`);

/** Starts a drag on `fromSel` and moves the pointer along `ys` (x fixed) in page time; returns what the other rows carried at the last sample. Leaves the drag OPEN (no drop). */
const dragOpen = (C, fromSel, itemsSel, axis, pts) => C.eval(`(async () => {
  const from = document.querySelector(${JSON.stringify(fromSel)}); if (!from) return { error: 'no source' };
  const rects = () => [...document.querySelectorAll(${JSON.stringify(itemsSel)})].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  const before = rects();
  window.__dt = new DataTransfer();
  // IDX-600/603: a drag shorter than TAB_DRAG.clickSlopPx (12 screen px) is a click, so the synthetic drag reports real screen coordinates and travels past it
  window.__scr = { x: 1000, y: 500 };
  from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt, screenX: 1000, screenY: 500 }));
  const r = from.getBoundingClientRect(); const pts = ${JSON.stringify(pts)};
  const fire = (x, y) => (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: window.__dt }));
  const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
  fire(x0, y0);
  await new Promise((res) => setTimeout(res, 50));
  const pick = rects(); // nothing may have moved or resized at pick-up
  const pickShift = Math.max(0, ...before.flatMap((b, i) => b.map((v, k) => Math.abs(v - (pick[i]?.[k] ?? 1e9)))));
  for (const [dx, dy] of pts) { fire(x0 + dx, y0 + dy); window.__scr = { x: 1000 + dx, y: 500 + dy }; from.dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: window.__dt, screenX: window.__scr.x, screenY: window.__scr.y })); await new Promise((res) => setTimeout(res, 60)); }
  await new Promise((res) => setTimeout(res, 260)); // the slide
  const items = [...document.querySelectorAll(${JSON.stringify(itemsSel)})];
  const lines = [...document.querySelectorAll('[data-live-line]')].filter((e) => e.style.display !== 'none');
  const lr = lines[0]?.getBoundingClientRect();
  const lastR = items.at(-1)?.getBoundingClientRect();
  const dragged = items.find((e) => e.hasAttribute('data-live-dragged'));
  return { n: items.length, moved: items.filter((e) => e.style.transform && e.style.transform !== 'none').length, transitioned: items.filter((e) => e.style.transition && e.style.transition !== 'none').length, dragged: items.filter((e) => e.hasAttribute('data-live-dragged')).length, transition: items[0] ? items[0].style.transition : null, lines: lines.length, lineBelowLast: lr && lastR ? Math.abs(lr.top + lr.height / 2 - lastR.bottom) : null, lift: dragged ? dragged.style.opacity : null, pickShift, last: [x0 + (pts.at(-1)?.[0] ?? 0), y0 + (pts.at(-1)?.[1] ?? 0)] };
})()`);
/** Samples every frame while a drop settles: a frame with NO transform/lift left but the OLD order still showing is the snap-then-reorder flicker. */
const watchFlicker = (C, itemsSel, idOf, before) => C.eval(`(() => {
  window.__flick = { frames: 0, bad: 0, done: false };
  const t0 = performance.now(); const before = ${JSON.stringify(before)};
  const tick = () => {
    const items = [...document.querySelectorAll(${JSON.stringify(itemsSel)})];
    const order = items.map((e) => (${idOf})(e)).join(',');
    const holding = items.some((e) => (e.style.transform && e.style.transform !== 'none') || e.hasAttribute('data-live-dragged'));
    window.__flick.frames++;
    if (!holding && order === before.join(',') && performance.now() - t0 < 900) window.__flick.bad++;
    if (performance.now() - t0 < 900) requestAnimationFrame(tick); else window.__flick.done = true;
  };
  requestAnimationFrame(tick); return true;
})()`);
const flicker = async (C) => { await until('flicker sampler', () => C.eval(`window.__flick?.done`), 4000).catch(() => undefined); return C.eval(`window.__flick`); };
const dragDrop = (C, x, y) => C.eval(`(() => {
  const el = document.elementFromPoint(${x}, ${y}) ?? document.body;
  el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, dataTransfer: window.__dt }));
  document.querySelector('[data-live-dragged]')?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__dt, screenX: window.__scr?.x ?? 0, screenY: window.__scr?.y ?? 0 }));
  window.dispatchEvent(new Event('dragend'));
})()`);

const hostCall = async (m, p) => { const h = await hostRpc(DIR); try { return await h.call(m, p); } finally { h.close(); } };
try {
  const ids = await seed();
  let { first, C } = await open();
  await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await C.eval(`document.documentElement.dataset.theme = 'dark'`);
  // Open four of the five; "docs" stays closed (never opened).
  for (const n of ['idx', 'website', 'notes', 'billing-service']) { await T(C, `return s.actions.openProject(${JSON.stringify(ids[n])})`); await sleep(300); }
  await T(C, `return s.actions.openProject(${JSON.stringify(ids.idx)})`);
  await until('tabs', async () => (await stripIds(C)).length === 4, 8000);
  await T(C, `s.setState({ nav: { ...s.getState().nav, expanded: [] } }); return 1`);
  // IDX-1433: the window's store holds a project's chats only once something shows them (no "This project" list loads them any more), so the seeded chats are read
  // from the host and put in the store, the way a loaded list would (the checks below simulate Needs you and working states on them).
  {
    const rows = (await hostCall('session.list', {})).filter((r) => !r.archived);
    await T(C, `const st = s.getState(); const add = {}; for (const r of ${JSON.stringify(rows)}) add[r.id] = r; s.setState({ sessions: { ...add, ...st.sessions } }); return Object.keys(add).length`);
  }

  // 1. the sidebar = the tabs
  const strip = await stripIds(C);
  const side = await sideIds(C);
  // IDX-1433 (design v5): the sidebar's one Projects list holds EVERY open project, the one in front included (`<OtherProjects currentId={null} labelled>`).
  check('1 the sidebar lists every open project (the one in front too), in the open-project order', JSON.stringify(side) === JSON.stringify(strip), { strip, side });
  check('1 a project that is not open (docs) is not in the sidebar, though it has chats', !side.includes(ids.docs) && !strip.includes(ids.docs));
  // IDX-955: #739 dropped the Projects count button, so none must be drawn
  check('1 the section is named Projects (design v5), and has no Go to project… / All projects rows or menu copies (ticket 456: Projects row, ⌘P)', await C.eval(`!!document.querySelector('section[aria-label="Projects"][data-sidebar-section=other-projects]') && !document.querySelector('[data-open-project]') && !document.querySelector('[data-all-projects]') && ![...document.querySelectorAll('button')].some((b) => /^Projects\\s+\\d/.test(b.innerText.trim()))`));

  // 2. closing
  // IDX-1259: closing is the sidebar row's menu (Close project), which calls this action; there is no strip tab with an x any more.
  const closeProj = (id) => T(C, `s.actions.closeProject(${JSON.stringify(id)}); return 1`);
  check('2 the header draws no project tab strip (so no tab close button, IDX-1259)', await C.eval(`!document.querySelector('header [data-strip-tab], header [data-strip-close]')`));
  const posBefore = (await winIds(C)).indexOf(ids.website);
  await closeProj(ids.website);
  check('2 closing a project removes it from the sidebar and the open projects at once', await until('closed', async () => !(await sideIds(C)).includes(ids.website) && !(await stripIds(C)).includes(ids.website), 5000).catch(() => false));
  const tt = await until('toast', async () => { const t = await toasts(C); return /Closed .website./.test(t) ? t : null; }, 5000).catch(() => null);
  check('2 a calm notice says Closed “website” with Undo', !!tt && /Undo/.test(tt), tt);
  check('2 nothing was deleted: the project\'s chats are still there', (await T(C, `return Object.values(s.getState().sessions).filter((x) => x.projectId === ${JSON.stringify(ids.website)}).length`)) === 6);
  await clickBtn(C, 'button', '^Undo$');
  check('2 Undo puts the project back in its place', await until('undo', async () => (await winIds(C)).indexOf(ids.website) === posBefore && (await sideIds(C)).includes(ids.website), 5000).catch(() => false), await winIds(C));

  // 2b. a project with a working chat asks once
  await T(C, `const st = s.getState(); const x = Object.values(st.sessions).find((q) => q.projectId === ${JSON.stringify(ids.notes)}); s.setState({ sessions: { ...st.sessions, [x.id]: { ...x, status: 'working' } } }); return x.id`);
  await closeProj(ids.notes);
  const dlg = await until('dialog', () => C.eval(`(() => { const d = document.querySelector('[data-testid=close-project-confirm]'); return d ? { text: d.innerText, focus: document.activeElement?.innerText } : null; })()`), 5000).catch(() => null);
  check('2b a project with a working chat asks once, lists the chat, and Keep open has focus', !!dlg && /Fix the login|Write the release|Plan the week|Draft the email|What changed|Review the diff/.test(dlg.text) && /Keep open/.test(dlg.focus ?? ''), dlg);
  check('2b nothing closed while the question is open', (await stripIds(C)).includes(ids.notes));
  await C.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await until('close question gone', async () => !(await C.eval(`!!document.querySelector('[data-testid=close-project-confirm]')`)) ? true : null, 4000);
  check('2b Esc keeps the project open (Cancel is the default)', (await stripIds(C)).includes(ids.notes) && !(await C.eval(`!!document.querySelector('[data-testid=close-project-confirm]')`)));
  await closeProj(ids.notes);
  await until('dialog 2', () => C.eval(`!!document.querySelector('[data-testid=close-project-confirm]')`), 5000);
  await clickBtn(C, '[data-testid=close-project-confirm] button', '^Close project$');
  check('2b confirming closes it, with the same Undo notice', await until('closed 2', async () => !(await stripIds(C)).includes(ids.notes), 5000).catch(() => false) && /Undo/.test(await toasts(C)));

  // 3. Needs you / working from a closed project
  const waitingChat = (await T(C, `return Object.values(s.getState().sessions).filter((x) => x.projectId === ${JSON.stringify(ids.notes)}).map((x) => x.id)`))[1];
  await T(C, `s.setState({ attention: [{ sessionId: ${JSON.stringify(waitingChat)}, projectId: ${JSON.stringify(ids.notes)}, kind: 'permission', since: Date.now() - 300000, summary: 'Run the tests?' }] }); return 1`);
  const workingChat = (await T(C, `return Object.values(s.getState().sessions).filter((x) => x.projectId === ${JSON.stringify(ids['billing-service'])}).map((x) => x.id)`))[0];
  await closeProj(ids['billing-service']);
  await until('billing closed', async () => !(await stripIds(C)).includes(ids['billing-service']), 5000);
  const markWorking = `const st = s.getState(); const x = st.sessions[${JSON.stringify(workingChat)}]; if (x) s.setState({ sessions: { ...st.sessions, [x.id]: { ...x, status: 'working' } } }); return x ? x.status : 'missing'`;
  await T(C, markWorking);
  const waitTitle = await T(C, `return s.getState().sessions[${JSON.stringify(waitingChat)}]?.title ?? ''`);
  await mode(C, 'side');
  await T(C, `s.actions.setNav({ otherOpen: true }); return 1`);
  await C.eval(`window.__idxTest.actions.openHome()`); // IDX-1259: the status strip counts button is gone; the Inbox opens by its action (shortcut inbox.go)
  // Needs you is the one list for a waiting chat, including one whose project is closed (ticket 1183). The Inbox still lists it.
  // IDX-1433 (IDX-1259): the sidebar's Needs you rail is gone (no `[data-needs-row]` is drawn); the Inbox is the one list, so that half of the check is retired.
  check('3 a chat that needs you in a closed project is in the Inbox', await until('inbox', () => C.eval(`(() => {
    const title = ${JSON.stringify(String(waitTitle).slice(0, 24))};
    const rail = true;
    const listed = [...document.querySelectorAll('[data-testid=inbox-row]')].some((e) => (e.innerText || '').includes(title));
    return rail && listed ? true : null;
  })()`), 5000).catch(() => false));
  // IDX-1433 (IDX-1259, #1222): "Running in closed projects" is not drawn in the labelled v5 Projects list (`labelled ? null : <ClosedRunning>`), so its check is retired;
  // a working chat of a closed project is still counted by the Inbox's Working list, which this run does not drive.
  if (SHOTS) {
    mkdirSync(OUT, { recursive: true });
    const shoot = async (name, w, h, dpr) => {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
      await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
      await sleep(900);
      for (const theme of ['dark', 'light']) {
        await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
        await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
        await sleep(300);
        const shot = await C.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, `${name}-${w}-${theme}.png`), Buffer.from(shot.data, 'base64'));
      }
      await C.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await C.eval(`document.documentElement.dataset.theme = 'dark'`);
    };
    await shoot('rest', 5120, 2880, 1);
    await shoot('rest', 1280, 800, 2);
  }
  await C.eval(`([...document.querySelectorAll('[data-testid=inbox-row]')].find((r) => (r.innerText || '').includes(${JSON.stringify(String(waitTitle).slice(0, 24))}))?.querySelector('[data-testid=row-title]') || {}).click?.()`);
  await C.eval(`document.querySelector('[data-testid=inbox-open]')?.click()`);
  check('3 opening that Inbox row reopens the project and focuses that chat', await until('reopened', async () => (await winIds(C)).includes(ids.notes) && (await frontId(C)) === ids.notes && (await T(C, `return s.getState().activeSessionByProject[${JSON.stringify(ids.notes)}]`)) === waitingChat, 8000).catch(() => false), { win: await winIds(C), front: await frontId(C) });
  await T(C, `s.setState({ attention: [] }); return 1`);
  await T(C, `return s.actions.openProject(${JSON.stringify(ids.idx)})`);
  await until('idx front', async () => (await frontId(C)) === ids.idx, 5000);
  // restore a tidy set for the drag checks: idx (front), website, notes
  await T(C, `return s.actions.openProject(${JSON.stringify(ids['billing-service'])})`);
  await T(C, `return s.actions.openProject(${JSON.stringify(ids.idx)})`);
  await until('four tabs', async () => (await stripIds(C)).length === 4, 8000);

  // 4. live reorder: sidebar projects (vertical)
  await mode(C, 'side');
  const rowSel = (id) => `[data-project-row="${id}"] [data-project-open]`;
  const sideBefore = await sideIds(C);
  // The lift and the insertion line sit on the reorder root (the row), which is inside the project li.
  const rowItems = '[data-sidebar-section=other-projects] [data-reorder-list="projects:active"]';
  const rect = await C.eval(`(() => { const r = document.querySelector(${JSON.stringify(rowSel(sideBefore[0]))}).getBoundingClientRect(); const l = document.querySelector(${JSON.stringify(rowSel(sideBefore.at(-1)))}).getBoundingClientRect(); return { dy: l.top - r.top + 4 }; })()`);
  const mid = await dragOpen(C, rowSel(sideBefore[0]), rowItems, 'y', [[0, rect.dy / 3], [0, (rect.dy * 2) / 3], [0, rect.dy]]);
  check('4 mid-drag (sidebar projects, ticket 421) NO row slides: no neighbour transform or transition, the dragged row is lifted, exactly one insertion line shows at the landing place, nothing moved at pick-up', mid.n >= 3 && mid.moved === 0 && mid.transitioned === 0 && mid.dragged === 1 && mid.lines === 1 && mid.lift !== '' && mid.lineBelowLast !== null && mid.lineBelowLast < 6 && mid.pickShift < 0.5, mid);
  check('4 mid-drag nothing has been reordered yet in the store (the gap is visual until the drop)', JSON.stringify(await sideIds(C)) === JSON.stringify(sideBefore));
  if (SHOTS) {
    for (const [w, h, dpr] of [[5120, 2880, 1], [1280, 800, 2]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
      await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
      await sleep(500);
      // the drag is re-run at this size (the layout moved): end the previous one first
      await dragDrop(C, mid.last[0], mid.last[1]).catch(() => undefined);
      await sleep(300);
      const so = await sideIds(C);
      const r2 = await C.eval(`(() => { const a = document.querySelector(${JSON.stringify(rowSel(so[0]))}).getBoundingClientRect(); const b = document.querySelector(${JSON.stringify(rowSel(so.at(-1)))}).getBoundingClientRect(); return b.top - a.top + 4; })()`);
      const m = await dragOpen(C, rowSel(so[0]), rowItems, 'y', [[0, r2 / 2], [0, r2]]);
      for (const theme of ['dark', 'light']) {
        await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
        await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
        await sleep(250);
        const shot = await C.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, `drag-sidebar-${w}-${theme}.png`), Buffer.from(shot.data, 'base64'));
      }
      await dragDrop(C, m.last[0], m.last[1]);
      await sleep(400);
      await C.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
      await sleep(400);
    }
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await C.eval(`document.documentElement.dataset.theme = 'dark'`);
  }
  // restart a clean drag at 1440 and drop it for the order check
  await dragDrop(C, mid.last[0], mid.last[1]).catch(() => undefined);
  await sleep(300);
  const sb2 = await sideIds(C);
  const rr = await C.eval(`(() => { const a = document.querySelector(${JSON.stringify(rowSel(sb2[0]))}).getBoundingClientRect(); const b = document.querySelector(${JSON.stringify(rowSel(sb2.at(-1)))}).getBoundingClientRect(); return b.top - a.top + 4; })()`);
  const m2 = await dragOpen(C, rowSel(sb2[0]), rowItems, 'y', [[0, rr / 2], [0, rr]]);
  await watchFlicker(C, rowItems, `(el) => el.dataset.reorderId ?? ''`, sb2);
  await dragDrop(C, m2.last[0], m2.last[1]);
  const landed = await until('landed', async () => { const o = await sideIds(C); return o.at(-1) === sb2[0] ? o : null; }, 5000).catch(() => null);
  check('4 dropping the first project below the last lands it last (where the gap was); the shared project order (nav.order.projects, IDX-383) follows; IDX-1433: the open list of the window is no longer ordered by it', !!landed && JSON.stringify((await T(C, `return s.getState().nav.order.projects`)).filter((id) => landed?.includes(id))) === JSON.stringify(landed), { sb2, landed, strip: await stripIds(C) });
  const fl = await flicker(C);
  check('4 after the drop no row keeps a transform, the lift or the line', await until('settled', () => C.eval(`![...document.querySelectorAll('[data-live-reorder], [data-live-dragged], [data-live-line]')].length && ![...document.querySelectorAll('li')].some((e) => e.style.transform)`), 3000).catch(() => false));
  check('4 the drop shows no frame with the OLD order and the drag marks already gone (no snap-then-reorder)', fl && fl.frames > 5 && fl.bad === 0, fl);
  // a cancelled sidebar drag (Esc / dropped outside) leaves nothing behind
  const sbc = await sideIds(C);
  const rc = await C.eval(`(() => { const a = document.querySelector(${JSON.stringify(rowSel(sbc[0]))}).getBoundingClientRect(); const b = document.querySelector(${JSON.stringify(rowSel(sbc.at(-1)))}).getBoundingClientRect(); return b.top - a.top + 4; })()`);
  await dragOpen(C, rowSel(sbc[0]), rowItems, 'y', [[0, rc / 2], [0, rc]]);
  await C.eval(`window.dispatchEvent(new Event('dragend'))`);
  await until('sidebar drag cancelled', async () => JSON.stringify(await sideIds(C)) === JSON.stringify(sbc) && await C.eval(`![...document.querySelectorAll('[data-live-reorder], [data-live-dragged], [data-live-line]')].length`) ? true : null, 4000);
  check('4 a cancelled sidebar drag changes nothing: same order, no line, no lift', JSON.stringify(await sideIds(C)) === JSON.stringify(sbc) && await C.eval(`![...document.querySelectorAll('[data-live-reorder], [data-live-dragged], [data-live-line]')].length`));

  // 4c. chats in This project (manual order) and reduced motion
  await mode(C, 'side');
  // IDX-1433: no "This project" list; the chats are the rows under the project's own line in the one Projects list, once it is expanded.
  await T(C, `s.actions.setNav({ expanded: [${JSON.stringify(ids.idx)}] }); return 1`);
  await sleep(600);
  const CHATS_OF = `[data-sidebar-section=other-projects] [data-project-row="${ids.idx}"] [data-chat-row]`;
  const chatRows = await C.eval(`[...document.querySelectorAll(${JSON.stringify(CHATS_OF)})].map((e) => e.dataset.chatRow)`);
  if (chatRows.length >= 3) {
    const cr = (id) => `[data-chat-row="${id}"] > button`;
    const dy = await C.eval(`(() => { const a = document.querySelector(${JSON.stringify(cr(chatRows[0]))}).getBoundingClientRect(); const b = document.querySelector(${JSON.stringify(cr(chatRows[2]))}).getBoundingClientRect(); return b.top - a.top + 4; })()`);
    const cm = await dragOpen(C, cr(chatRows[0]), `[data-reorder-list^="chats:${ids.idx}:"]`, 'y', [[0, dy / 2], [0, dy]]);
    check('4c mid-drag the chat rows are calm too (no slide, lifted row, one line; sidebar chats, manual order)', cm.moved === 0 && cm.transitioned === 0 && cm.dragged === 1 && cm.lines === 1, cm);
    await dragDrop(C, cm.last[0], cm.last[1]);
    const co = await until('chat order', async () => { const o = await C.eval(`[...document.querySelectorAll(${JSON.stringify(CHATS_OF)})].map((e) => e.dataset.chatRow)`); return o.indexOf(chatRows[0]) > 1 ? o : null; }, 5000).catch(() => null);
    check('4c the chat lands where the gap was and the order is kept', !!co, { chatRows, co });
  } else check('4c the project lists at least three chats', false, chatRows);
  await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(200);
  const sb3 = await sideIds(C);
  const rm = await dragOpen(C, rowSel(sb3[0]), rowItems, 'y', [[0, 20], [0, 60], [0, 100]]);
  check('4d under reduced motion the sidebar drag is the same calm line (nothing animates)', rm.moved === 0 && rm.transitioned === 0, rm);
  await dragDrop(C, rm.last[0], rm.last[1]);
  await sleep(500);
  await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

  // 5. empty state and the Go to project… palette
  await T(C, `const st = s.getState(); s.setState({ sessions: Object.fromEntries(Object.entries(st.sessions).map(([k, x]) => [k, { ...x, status: 'idle' }])) }); return 1`);
  for (const id of (await stripIds(C)).filter((x) => x !== ids.idx)) {
    await closeProj(id);
    await C.eval(`([...document.querySelectorAll('[data-testid=close-project-confirm] button')].find((b) => /^Close project/.test((b.innerText || '').trim())) || {}).click?.()`);
    await until(`closed ${id}`, async () => !(await stripIds(C)).includes(id), 4000).catch(() => false);
  }
  // ticket 1160: the strip is there only with two or more open projects, so one project left is the window's project list, not a single tab.
  check('5 only the front project stays open', await until('only front open', async () => { const w = await winIds(C); return w.length === 1 && w[0] === ids.idx; }, 8000).catch(() => false), await winIds(C));
  // IDX-955: #739 dropped the empty note and the Projects count; with a project in front and nothing else open the list says nothing
  await mode(C, 'side');
  check('5 with nothing else open the sidebar adds no empty note', await C.eval(`!document.querySelector('[data-open-projects-empty]') && !/No other project is open/.test(document.body.innerText)`));
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true, 'projects')`); // ⌘P
  check('5 Go to project (⌘P) opens the palette on projects (recent first, no commands)', await until('palette', () => C.eval(`(() => { const i = document.querySelector('input[aria-label="Go to a project (recent first)"]'); const o = [...document.querySelectorAll('[role=option]')].map((e) => e.innerText); return i && o.length >= 3 && !o.some((t) => /New chat|Toggle/.test(t)) ? o : null; })()`), 6000).catch(() => false));
  await C.eval(`[...document.querySelectorAll('[role=option]')].find((e) => /^docs/.test(e.innerText))?.click()`);
  check('5 choosing docs (never opened) adds it as a tab and a sidebar entry at the end and brings it to the front', await until('opened', async () => (await stripIds(C)).length === 2 && (await frontId(C)) === ids.docs, 8000).catch(() => false), await stripIds(C));
  // 6. IDX-457: the Projects table is keyboard-driven again: Up / Down move the highlighted row, Enter opens it
  const press = async (key, vk) => { await C.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: vk }); await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: vk }); await sleep(150); };
  const activeRow = () => C.eval(`document.querySelector('[data-projects-row][data-active]')?.getAttribute('data-projects-row') ?? null`);
  const rowOrder = () => C.eval(`[...document.querySelectorAll('[data-projects-row]')].map((r) => r.getAttribute('data-projects-row'))`);
  await T(C, `return s.actions.openProjects()`);
  check('6 the Projects page lists the projects and the first row is highlighted', await until('projects page', async () => (await rowOrder()).length >= 2 && (await activeRow()) !== null, 8000).catch(() => false), await rowOrder());
  await C.eval(`document.querySelector('[data-projects-page] input[type=search]')?.focus()`);
  const order = await rowOrder();
  const row0 = await activeRow();
  await press('ArrowDown', 40);
  const row1 = await activeRow();
  check('6 Down moves the highlight to the next row', row0 === order[0] && row1 === order[1], { row0, row1, order });
  await press('ArrowUp', 38);
  check('6 Up moves it back', (await activeRow()) === order[0], await activeRow());
  await press('ArrowDown', 40);
  await press('Enter', 13);
  check('6 Enter opens the highlighted project', await until('opened', async () => (await frontId(C)) === order[1], 8000).catch(() => false), { want: order[1], got: await frontId(C) });
  if (SHOTS) log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 700));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
