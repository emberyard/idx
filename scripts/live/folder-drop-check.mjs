#!/usr/bin/env node
// Folder drop check (IDX-390): live, hidden, scratch. Run after `pnpm build`:
//
//   pnpm build && scripts/live/live-lock.sh folderdrop pnpm live:folderdrop [outDir]
//
// A hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). The drops are REAL
// drag events from the browser engine (CDP `Input.dispatchDragEvent` carrying real paths on disk, so `webUtils.getPathForFile` and
// `webkitGetAsEntry().isDirectory` answer exactly as for a Finder drag), not synthetic DOM events. Bug it guards (v0.1.33): a
// folder dragged from Finder opened a project only on the sidebar and Home's Projects; the tab strip, top bar, empty areas and
// the chat did nothing or attached it as a file. One window-level model now:
//   1. a folder dropped on each surface (sidebar, tab strip, top bar, Home, empty chat, transcript) opens as a project, activates
//      it, says "Opened <name>"; the same folder again just activates it (no second project);
//   2. a file dropped outside the message box gets the hint "Drop onto the message box to attach" and creates no project;
//   3. a folder on the message box attaches as context AND the toast offers "Open as project" (works);
//   4. while a folder is over the window there is ONE highlight ("Drop a folder to open it as a project"), none from the chat
//      column or message box; it clears when the drag leaves or ends;
//   5. a drop on any of these never navigates the window away (location + a page marker survive);
//   6. a terminal keeps typing the dropped path (not a project);
//   7. macOS open-file (a folder on the Dock icon, `open -a IDX folder`) opens it as a project; a file is ignored.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickButton, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, settled, sleep, until, untilGone, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-folderdrop-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-folderdrop-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

const FIX = join(DIR, 'fixtures');
mkdirSync(FIX, { recursive: true });
const dirs = {};
for (const n of ['sidebar', 'tabs', 'topbar', 'home', 'empty', 'transcript', 'again', 'composer', 'dock']) { dirs[n] = join(FIX, `drop-${n}`); mkdirSync(dirs[n], { recursive: true }); }
const FILE = join(FIX, 'notes.txt');
const PNG = join(FIX, 'shot.png');
writeFileSync(FILE, 'hello');
writeFileSync(PNG, Buffer.from('89504e470d0a1a0a', 'hex'));
mkdirSync(join(DIR, 'projects', 'alpha'), { recursive: true });
mkdirSync(join(DIR, 'projects', 'beta'), { recursive: true });

let run; let host; let M;
try {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('nav[aria-label=Sidebar]')`));
  const alpha = await host.call('project.create', { path: join(DIR, 'projects', 'alpha') });
  const beta0 = await host.call('project.create', { path: join(DIR, 'projects', 'beta') });
  await openProject(M, alpha.id); await openProject(M, beta0.id);
  await until('alpha in sidebar', () => M.eval(`/alpha/.test(document.querySelector('nav[aria-label=Sidebar]')?.innerText ?? '')`), 15000);
  await M.eval(`window.__marker = 'alive-' + location.href`);
  const startHref = await M.eval('location.href');

  // ---- helpers ----
  const text = () => M.eval(`document.body.innerText`);
  const projects = async () => (await host.call('project.list', {})).map((p) => p.path);
  const centre = (sel) => M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), r: [r.left, r.top, r.width, r.height].map(Math.round) }; })()`);
  /** A point on `sel` that is not a button or field (so the drop lands on the surface itself, like an empty bit of the bar). */
  const blank = (sel) => M.eval(`(() => {
    const root = document.querySelector(${JSON.stringify(sel)}); if (!root) return null; const r = root.getBoundingClientRect();
    for (let y = r.bottom - 6; y > r.top; y -= 12) for (let x = r.right - 8; x > r.left; x -= 10) {
      const e = document.elementFromPoint(x, y); if (!e || !root.contains(e)) continue;
      if (e.closest('button, input, textarea, [role=tab], a, [role=menuitem], [role=treeitem], li')) continue;
      return { x: Math.round(x), y: Math.round(y), tag: e.tagName };
    } return null; })()`);
  const drag = async (type, pt, paths) => M.send('Input.dispatchDragEvent', { type, x: pt.x, y: pt.y, data: { items: [], files: paths, dragOperationsMask: 1 } });
  const dropOn = async (pt, paths) => { await drag('dragEnter', pt, paths); await drag('dragOver', pt, paths); await drag('drop', pt, paths); };
  const settle = () => sleep(700);
  const alive = async () => (await M.eval('location.href')) === startHref && (await M.eval('window.__marker')) === `alive-${startHref}`;
  const tabSelected = () => M.eval(`[...document.querySelectorAll('[role=tab][aria-selected=true]')].map((t) => t.innerText.trim())`);
  const activeIs = async (name) => (await text()).includes(name) && ((await tabSelected()).some((t) => t.includes(name)) || (await M.eval(`document.title`)).includes(name));
  const highlight = () => M.eval(`(() => ({ window: !!document.querySelector('[data-testid=window-drop-zone]'), chat: !!document.querySelector('[data-testid=chat-drop-zone]'), composer: /Drop to attach/.test(document.body.innerText), text: document.querySelector('[data-testid=window-drop-zone]')?.innerText ?? '' }))()`);
  const toastText = async () => (await text());

  // Make the strip show (needs 2+ open projects) by opening beta, then go to alpha.
  await M.eval(`(() => { const b = [...document.querySelectorAll('nav[aria-label=Sidebar] button')].find((x) => /^beta$/.test(x.innerText.trim())); if (b) b.click(); })()`);
  await sleep(800);
  await M.eval(`(() => { const b = [...document.querySelectorAll('nav[aria-label=Sidebar] button')].find((x) => /^alpha$/.test(x.innerText.trim())); if (b) b.click(); })()`);
  await sleep(800);
  await until('first screen', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], textarea[aria-label=Message]')`));

  // ---- 1. a folder on each surface ----
  const surfaces = [
    ['sidebar', () => blank('nav[aria-label=Sidebar]')],
    ['tabs', async () => (await centre('[role=tablist][aria-label=Projects]')) ? blank('[role=tablist][aria-label=Projects]') : null],
    ['topbar', () => blank('header[role=banner]')],
    ['empty', async () => { const c = await centre('[data-placement]'); return c ? { x: c.r[0] + c.r[2] - 14, y: c.y } : null; }], // the bare strip right of the reading column
    ['transcript', async () => { const c = await centre('[data-placement]'); return c ? { x: c.x, y: Math.round(c.r[1] + 80) } : null; }],
  ];
  for (const [name, find] of surfaces) {
    const pt = await find();
    if (!pt) { check(`${name}: a drop point exists on the surface`, false, 'surface not found'); continue; }
    const before = await projects();
    await dropOn(pt, [dirs[name]]);
    await settle();
    const after = await projects();
    check(`${name}: a folder dropped here opens it as a project`, after.includes(dirs[name]) && !before.includes(dirs[name]), { pt, added: after.filter((p) => !before.includes(p)) });
    check(`${name}: and activates it with the calm "Opened" toast`, (await toastText()).includes(`Opened drop-${name}`) && (await activeIs(`drop-${name}`)), (await tabSelected()));
    check(`${name}: the window did not navigate`, await alive());
    await M.shot(join(OUT, `drop-${name}.png`));
  }

  // Projects page (no project in front; was Home)
  await clickButton(M, '^Projects');
  await sleep(800);
  const homePt = await M.eval(`(() => { const s = document.querySelector('[data-projects-page], [data-home-page]'); const r = (s ?? document.querySelector('[data-new-chat-page]'))?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 10) } : null; })()`);
  if (homePt) {
    await dropOn(homePt, [dirs.home]);
    await settle();
    check('Home: a folder dropped on Home opens it as a project', (await projects()).includes(dirs.home));
    check('Home: the window did not navigate', await alive());
  } else check('Home: found', false);

  // Again: the same folder just activates it (one project, not two)
  const countBefore = (await projects()).filter((p) => p === dirs.sidebar).length;
  await dropOn((await blank('nav[aria-label=Sidebar]')) ?? { x: 100, y: 500 }, [dirs.sidebar]);
  await settle();
  check('the same folder again just activates it (no second project)', countBefore === 1 && (await projects()).filter((p) => p === dirs.sidebar).length === 1 && (await activeIs('drop-sidebar')));

  // ---- 2. a file outside the message box ----
  const topPt = await blank('header[role=banner]');
  const projsBeforeFile = (await projects()).length;
  await dropOn(topPt, [FILE]);
  await settle();
  check('a file dropped on the top bar gets the hint and creates no project', (await toastText()).includes('Drop onto the message box to attach') && (await projects()).length === projsBeforeFile);
  await dropOn(topPt, [PNG]);
  await settle();
  check('an image dropped there also only hints', (await projects()).length === projsBeforeFile && (await alive()));

  // ---- 3. a folder on the message box ----
  await M.eval(`(async () => { const b = document.querySelector('nav[aria-label=Sidebar]'); })()`);
  const tx = await centre('textarea[aria-label=Message]');
  if (tx) {
    await dropOn({ x: tx.x, y: tx.y }, [dirs.composer]);
    await settle();
    const t = await toastText();
    check('composer: the folder attaches as context', await M.eval(`!!document.querySelector('ul[aria-label=Attachments] li')`), t.slice(0, 200));
    check('composer: the toast offers "Open as project"', t.includes('Open as project'));
    check('composer: the folder was NOT opened as a project by the drop itself', !(await projects()).includes(dirs.composer));
    const clicked = await clickButton(M, '^Open as project$');
    await until('composer folder is a project', async () => (await projects()).includes(dirs.composer), 5000).catch(() => {});
    check('composer: "Open as project" opens it', (await projects()).includes(dirs.composer), { clicked, tail: (await projects()).slice(-3) });
  } else check('composer: found', false);

  // ---- 4. one highlight ----
  const chatCol = await centre('[data-placement]');
  const pts = [['chat area', chatCol ? { x: chatCol.r[0] + chatCol.r[2] - 14, y: chatCol.y } : null], ['top bar', topPt], ['sidebar', await blank('nav[aria-label=Sidebar]')]];
  for (const [name, p] of pts) {
    if (!p) { check(`highlight over ${name}`, false, 'no point'); continue; }
    await drag('dragEnter', p, [dirs.dock]); await drag('dragOver', p, [dirs.dock]);
    await sleep(150);
    const h = await highlight();
    check(`highlight over ${name}: exactly one, the window's`, h.window && !h.chat && !h.composer && /Drop a folder to open it as a project/.test(h.text), h);
    if (name === 'chat area') await M.shot(join(OUT, 'drop-highlight.png'));
    await drag('dragCancel', p, [dirs.dock]);
    await untilGone(`highlight over ${name}`, async () => (await highlight()).window);
    check(`highlight over ${name}: gone when the drag ends`, !(await highlight()).window);
  }
  if (tx) {
    await drag('dragEnter', { x: tx.x, y: tx.y }, [dirs.dock]); await drag('dragOver', { x: tx.x, y: tx.y }, [dirs.dock]);
    await sleep(150);
    const h = await highlight();
    check('over the message box: no window highlight (it shows its own "Drop to attach")', !h.window && h.composer, h);
    await drag('dragCancel', { x: tx.x, y: tx.y }, [dirs.dock]);
    await sleep(700);
  }

  // ---- 5. a missed drop never navigates (a corner, the very edge) ----
  for (const p of [{ x: 2, y: 2 }, { x: 1438, y: 898 }, { x: 720, y: 3 }]) await dropOn(p, [FILE]);
  check('drops on the edges and corners never navigate the window', await hold('window stays', () => alive(), 900), await M.eval('location.href'));

  // ---- 6. terminal keeps typing the path ----
  // The rail's Terminal button only shows the panel. A session (and its .xterm) starts from New terminal, which openTerminal does.
  const termOpen = await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Terminal|New terminal)$/i.test((x.getAttribute('aria-label') || x.innerText || '').trim())); if (b) b.click(); return !!(b || window.__idxTest?.actions?.openTerminal); })()`);
  check('terminal: the Terminal button is on screen', termOpen === true, { termOpen });
  await M.eval(`if (!document.querySelector('.xterm') && window.__idxTest?.actions?.openTerminal) window.__idxTest.actions.openTerminal()`);
  await until('terminal surface', () => M.eval(`!!document.querySelector('.xterm')`), 8000);
  const term = await centre('.xterm');
  check('terminal: the surface has a place to drop', !!term);
  if (term) {
    const before = (await projects()).length;
    await dropOn({ x: term.x, y: term.y }, [dirs.dock]);
    // WebGL draws the screen on a canvas. The path is on xterm's buffer (and the accessibility text), not only .innerText.
    const termHasPath = () => M.eval(`(() => {
      const dom = document.querySelector('.xterm')?.innerText ?? '';
      const tabs = Object.values(window.__idxTest?.getState?.().terminals ?? {}).flat();
      const lines = tabs.flatMap((t) => window.__idxTerm?.inspect?.(t.id)?.lines ?? []);
      return (dom + '\\n' + lines.join('\\n')).includes('drop-dock');
    })()`);
    await until('path typed in the terminal', termHasPath, 8000);
    check('terminal: a dropped folder types its path and does not open a project', (await projects()).length === before && await termHasPath());
  }

  // ---- 7. macOS open-file (Dock icon, open -a) ----
  const dockedBefore = await projects();
  await run.main.eval(`process.mainModule.require('electron').app.emit('open-file', { preventDefault() {} }, ${JSON.stringify(dirs.dock)})`);
  await until('dock folder is a project', async () => (await projects()).includes(dirs.dock), 8000).catch(() => {});
  check('open-file with a folder (Dock drop, open -a) opens it as a project', (await projects()).includes(dirs.dock) && !dockedBefore.includes(dirs.dock));
  const n = (await projects()).length;
  await run.main.eval(`process.mainModule.require('electron').app.emit('open-file', { preventDefault() {} }, ${JSON.stringify(FILE)})`);
  let fileOpened = false;
  await until('plain file stayed ignored', async () => {
    if ((await projects()).length !== n) { fileOpened = true; return true; }
    return null;
  }, 1500).catch(() => null);
  check('open-file with a plain file is ignored', !fileOpened && (await projects()).length === n);

  await M.shot(join(OUT, 'folder-drop-final.png'));
  void alpha;
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  M?.close();
  if (run) await run.close().catch(() => {});
  await settled(run);
  const left = killLeftovers(DIR);
  check('quit: no process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'folder-drop-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
