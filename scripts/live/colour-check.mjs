#!/usr/bin/env node
// Project colour live check (ticket 379, reworked in IDX-424): run before a release that touches project icons, the project menu or the accent tokens, after `pnpm build`.
//
//   node scripts/live/colour-check.mjs [outDir]      (pnpm live:colour; run it as scripts/live/live-lock.sh colour pnpm live:colour)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Five projects open as tabs:
//   IDX-424: every strip / sidebar folder icon is the SAME calm colour (one token, low saturation, no hover text: nothing auto-assigned);
//   the project menu offers Default + 7 optional colours, choosing one changes the tab, the sidebar row and the command palette at once,
//   survives a relaunch, Default puts the shared colour back;
//   pictures (CDP only) of the strip + sidebar and the menu in both themes at 5120x2880, 2560x1440 and 1280x800 go to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TIP_OF, hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-colour-shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-colour-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;
const NAMES = ['rebel-lekhak', 'yt-metrics', 'universal-tool', 'llm-rating-on-videos', 'rahul-fitness'];

async function seed() {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of NAMES) {
    const path = join(DIR, 'projects', n);
    mkdirSync(path, { recursive: true });
    ids.push((await host.call('project.create', { path })).id);
  }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  return ids;
}
const open = async (ids) => {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1600,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  for (const id of ids) await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(id)})`);
  await C.eval(`window.__idxTest.actions.setNav({ otherOpen: true })`);
  await until('open projects', () => C.eval(`window.__idxTest.getState().windowProjectIds.length >= ${ids.length}`), 15000);
  await sleep(600);
  return { first, C };
};
/** What a person sees: the sRGB of each project icon (canvas round trip), and its saturation. */
const ICONS = `(() => {
  ${TIP_OF}
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', { willReadFrequently: true });
  const rgb = (css) => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = css; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const sat = ([r, g2, b]) => { const mx = Math.max(r, g2, b), mn = Math.min(r, g2, b); return mx === 0 ? 0 : (mx - mn) / mx; };
  // ticket 1191: the hover text is the kit tooltip on the icon (hovered one at a time), not a browser title.
  const read = async (root) => { const out = []; for (const e of root.querySelectorAll('svg[data-project-icon]')) { const c = rgb(getComputedStyle(e).color); out.push({ slot: e.dataset.projectColour ? Number(e.dataset.projectColour) : null, rgb: c, sat: +sat(c).toFixed(2), title: await __tipOf(e, 900) }); } return out; };
  return { read };
})()`;
// IDX-1259: the header draws no project tabs, so the project icons are read from the sidebar (This project + Other projects, Other projects open).
const tabIcons = (C) => C.eval(`(() => { const I = ${ICONS}; return I.read(document.querySelector('nav[aria-label=Sidebar]')); })()`);
const idOf = (C, name) => C.eval(`Object.values(window.__idxTest.getState().projects).find((p) => p.name === ${JSON.stringify(name)})?.id ?? null`);
const tabSlot = async (C, name) => rowSlot(C, await idOf(C, name));
const rowSlot = (C, id) => C.eval(`document.querySelector('[data-project-row="${id}"] svg[data-project-colour], [data-this-project="${id}"] svg[data-project-colour]')?.dataset.projectColour ?? null`);
const menuTexts = (C) => C.eval(`[...document.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
const clickItem = (C, re) => C.eval(`(() => { const e = [...document.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText.replace(/\\s+/g, ' ').trim())); e?.click(); return !!e; })()`);
// The project menu is the sidebar row's (right-click on its line). The project must not be in front (that one is the This project section), so put another one in front first.
const openTabMenu = async (C, name) => {
  const id = await idOf(C, name);
  const other = await C.eval(`Object.keys(window.__idxTest.getState().projects).find((x) => x !== ${JSON.stringify(id)})`);
  await C.eval(`window.__idxTest.actions.setNav({ otherOpen: true }); window.__idxTest.actions.openProject(${JSON.stringify(other)})`);
  await until(`row ${name}`, () => C.eval(`!!document.querySelector('[data-project-row="${id}"] [data-project-open]')`), 8000);
  await C.eval(`(() => { const t = document.querySelector('[data-project-row="${id}"] [data-project-open]'); t.scrollIntoView({ block: 'nearest' }); const b = t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 8, clientY: b.top + 8 })); })()`);
  await until('project menu', () => C.eval(`!!document.querySelector('[role=menuitem]')`), 5000);
};
const closeMenu = async (C) => { await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(250); };

try {
  const ids = await seed();
  let { first, C } = await open(ids);
  await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

  for (const theme of ['dark', 'light']) {
    await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await sleep(300);
    const icons = await tabIcons(C);
    check(`${theme}: IDX-424 every project icon in the sidebar is the same calm colour (one value, saturation < .2), no slot, no Project colour hover text`,
      icons.length >= 4 && new Set(icons.map((i) => i.rgb.join(','))).size === 1 && icons.every((i) => i.sat < 0.2 && i.slot === null && !/^Project colour/.test(i.title)), icons);
  }
  await C.eval(`document.documentElement.dataset.theme = 'dark'`);
  const prefs0 = await C.eval(`JSON.parse(localStorage.getItem('idx.prefs') || '{}')`);
  check('IDX-424: nothing assigns colours (no accentAssigned written, no picks)', !prefs0.accentAssigned && Object.keys(prefs0.accentByProject ?? {}).length === 0, { accentAssigned: prefs0.accentAssigned, accentByProject: prefs0.accentByProject });

  // the menu: Automatic + 7 colours, checked on the current one
  await openTabMenu(C, 'rebel-lekhak');
  // ticket 639: Project colour… sits under Project settings ▸ (one line per row; the current colour is its tooltip).
  await clickItem(C, '^Project settings');
  await until('project colour item', async () => (await menuTexts(C)).some((t) => /^Project colour…/.test(t)) ? true : null, 4000);
  check('the project menu ▸ Project settings has "Project colour…"', (await menuTexts(C)).some((t) => /^Project colour…/.test(t)), await menuTexts(C));
  await clickItem(C, '^Project colour…');
  await sleep(300);
  const sub = await menuTexts(C);
  check('its submenu lists Default and the seven optional colours, Default checked', sub.some((t) => /^Default/.test(t)) && ['Olive', 'Green', 'Mint', 'Teal', 'Blue', 'Cobalt', 'Pink'].every((n) => sub.some((t) => t === n || t.startsWith(`${n} `))) && (await C.eval(`document.querySelector('[role=menuitemcheckbox][aria-checked=true]')?.innerText.trim().startsWith('Default')`)), sub);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'menu-dark.png'), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await clickItem(C, '^Blue$');
  await sleep(500);
  const idRebel = ids[0];
  check('choosing Blue changes the project icon in the sidebar at once', (await tabSlot(C, 'rebel-lekhak')) === '5', await tabSlot(C, 'rebel-lekhak'));
  const chosenTitle = await C.eval(`(() => { ${TIP_OF} return __tipOf(document.querySelector('nav[aria-label=Sidebar] svg[data-project-colour="5"]')); })()`);
  check('...with a hover text that says it is the chosen project colour, not a status', /^Project colour: Blue\./.test(chosenTitle) && /not a status/.test(chosenTitle), chosenTitle);
  const others = (await tabIcons(C)).filter((i) => i.slot === null);
  check('...and the other projects keep the one calm colour', others.length === 4 && new Set(others.map((i) => i.rgb.join(','))).size === 1, others);
  await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(idRebel)})`);
  await sleep(500);
  const sideIcon = await rowSlot(C, idRebel);
  check('...and the sidebar (This project) shows the same colour on the folder icon', sideIcon === '5', sideIcon);
  // The sidebar spec (ticket 382, one channel per meaning): the colour is on the icon only, never on the name or a status.
  const only = await C.eval(`(() => { const h = document.querySelector('[data-project-row="${idRebel}"] svg[data-project-colour], [data-this-project="${idRebel}"] svg[data-project-colour]'); let e = h; while (e && !e.nextElementSibling) e = e.parentElement; const name = e?.nextElementSibling ?? null; return { icon: h ? getComputedStyle(h).color : null, name: name ? getComputedStyle(name).color : null, nameText: name?.textContent.trim().slice(0, 20) ?? null }; })()`);
  check('...and ONLY on the icon: the project name keeps the sidebar text colour', !!only.icon && !!only.name && only.icon !== only.name, only);
  await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(ids[1])})`);
  await sleep(500);
  const otherIcon = await rowSlot(C, idRebel);
  check('...and its Other projects row shows it', otherIcon === '5', otherIcon);
  // command palette
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
  const palette = await until('palette', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 8000).catch(() => false);
  await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); if (!i) return; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'rebel'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(400);
  await until('palette colour', () => C.eval(`document.querySelector('[role=listbox] svg[data-project-colour="5"]') !== null`), 8000);
  check('...and ⌘K shows it on the project result', palette && await C.eval(`document.querySelector('[role=listbox] svg[data-project-colour="5"]') !== null`), await C.eval(`document.querySelector('[role=listbox]')?.innerText.slice(0, 180) ?? 'no listbox'`));
  writeFileSync(join(OUT, 'palette-dark.png'), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await closeMenu(C);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  // Home / project browser
  await C.eval(`window.__idxTest.actions.openBrowser({ kind: 'projects' })`);
  await until('browser colour', () => C.eval(`document.querySelector('svg[data-project-colour="5"]') !== null`), 4000);
  check('...and the project browser shows it', await C.eval(`document.querySelector('svg[data-project-colour="5"]') !== null`));
  await closeMenu(C);

  // relaunch: remembered
  await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  ({ first, C } = await open([]));
  await C.eval(`window.__idxTest.actions.setNav({ otherOpen: true })`);
  await until('open projects back', () => C.eval(`window.__idxTest.getState().windowProjectIds.length >= 3`), 15000).catch(() => undefined);
  check('after a relaunch the chosen colour is still there', (await tabSlot(C, 'rebel-lekhak')) === '5', await tabSlot(C, 'rebel-lekhak'));

  // Automatic resets
  await openTabMenu(C, 'rebel-lekhak');
  await clickItem(C, '^Project settings');
  await sleep(300);
  await clickItem(C, '^Project colour…');
  await sleep(300);
  await clickItem(C, '^Default');
  await sleep(500);
  const prefs = await C.eval(`JSON.parse(localStorage.getItem('idx.prefs') || '{}').accentByProject ?? {}`);
  check('Default clears the choice (back to the shared calm colour)', prefs[idRebel] === undefined && (await tabSlot(C, 'rebel-lekhak')) === null, prefs);

  // pictures: the top-left of the window (sidebar + header), both themes, three sizes
  for (const [w, h, dpr] of [[5120, 2880, 1], [2560, 1440, 2], [1280, 800, 2]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
    await sleep(900);
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(300);
      const clip = { x: 0, y: 0, width: Math.min(w, 1400), height: Math.min(h, 520), scale: 1 };
      writeFileSync(join(OUT, `strip-${w}-${theme}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png', clip })).data, 'base64'));
    }
  }
  await C.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
