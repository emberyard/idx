#!/usr/bin/env node
// Latest first model menu and modes (IDX-710, IDX-711): live, hidden scratch IDX Dev, fake driver (synthetic model ids), CDP only.
// Run after `pnpm build`:
//
//   scripts/live/live-lock.sh modelmenu pnpm live:modelmenu [outDir]
//
// At 1440x900 and 3840x2160: the composer Model menu opens with a search box stuck to the top and every model in one list
// (newest first, nothing under "More models"). Typing filters, Enter picks, Escape closes and focus returns to the chip.
// A row the CLI gave no description for says "no description from Claude". A chat already on an older model names it on the
// chip and shows it checked, tagged Older. Settings > General > Latest models first: Off gives the CLI's own order.
// The Mode menu lists Ask first, Edits only, Plan only and Run without asking, each with one short line (IDX-1406); Auto and Don't ask only with Settings ▸ Advanced on.
// Auto (tagged Caution) and Don't ask are under More modes. Approve for me is a row, not a mode. Pictures go to outDir. Exit 0 only when all pass.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, killLeftovers, launch, livePorts, log, openProject, rendererFor, results, settled, sleep, until } from './lib.mjs';
import { GLOSSARY } from '../../packages/protocol/src/config.ts';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-modelmenu-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-modelmenu-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const ENV = { IDX_FAKE_DRIVER: '1' };
const { list, check } = results();
const q = (s) => JSON.stringify(s);
const SIZES = [{ name: '1440x900', width: 1440, height: 900 }, { name: '3840x2160', width: 3840, height: 2160 }];

let run; let host; let M;
const key = async (k, code, vk) => {
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  await sleep(200);
};
const menu = () => M.eval(`(() => {
  // IDX-1266: the model list is the picker tray above the box (rows are options of its list); the mode menu is still a menu.
  const m = document.querySelector('[data-model-tray], [role=menu][aria-label^="Permissions"]');
  if (!m) return null;
  const r = m.getBoundingClientRect();
  const rows = [...m.querySelectorAll('[role=menuitem], [role=menuitemcheckbox], [role=option]')].map((e) => ({ id: e.id, text: e.innerText.replace(/\\s+/g, ' ').trim(), checked: e.getAttribute('aria-checked') ?? (e.querySelector('[aria-label="In use"]') ? 'true' : null), disabled: e.getAttribute('aria-disabled') === 'true', tag: e.querySelector('[data-badge], .badge')?.textContent ?? null }));
  const labels = [...m.querySelectorAll('div')].map((e) => e.childNodes.length === 1 ? e.textContent.trim() : '').filter((t) => t && t.length < 40);
  const search = m.querySelector('[data-model-search]');
  const firstRow = m.querySelector('[role=menuitem], [role=menuitemcheckbox], [role=option]');
  const searchFirst = !!(search && firstRow && (search.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING));
  return { box: { l: r.left, t: r.top, r: r.right, b: r.bottom }, vw: innerWidth, vh: innerHeight, rows, labels, search: search ? { ph: search.placeholder, first: searchFirst } : null, active: m.getAttribute('aria-activedescendant') || document.activeElement?.getAttribute('aria-activedescendant'), focusInMenu: m.contains(document.activeElement) };
})()`);
const chip = (which) => M.eval(`(() => { const b = document.querySelector('[data-picker=${which}]'); if (!b) return null; const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label'), l: r.left, r: r.right, focused: document.activeElement === b }; })()`);
const openMenu = async (which) => { await M.eval(`document.querySelector('[data-picker=${which}]')?.click()`); return until(`${which} menu`, menu, 5000); };
// IDX-1433 (ticket 1379, #1335): the tray opens on a few models (COMPACT_MAX) with an "All <agent> models" button; the older rows are in the expanded list.
const expandAll = async () => { await M.eval(`document.querySelector('[data-model-tray] [data-switch-all]')?.click()`); await sleep(250); return menu(); };
const close = async () => { await key('Escape', 'Escape', 27); await until('menu closed', async () => (await menu()) === null, 4000).catch(() => null); };
const snap = async (name) => {
  // A picture of the open menu and its chip, clipped (a full 3840x2160 capture of a hidden window timed out under load); never fails the run.
  try {
    const m = await menu();
    const clip = m ? { x: Math.max(0, m.box.l - 80), y: Math.max(0, m.box.t - 80), width: Math.min(m.vw, m.box.r - m.box.l + 160), height: Math.min(m.vh, m.box.b - m.box.t + 200), scale: 1 } : undefined;
    const r = await Promise.race([M.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) }), sleep(20000).then(() => null)]);
    if (r) writeFileSync(join(OUT, name), Buffer.from(r.data, 'base64')); else log('picture skipped (capture slow)', name);
  } catch (e) { log('picture skipped', name, String(e).slice(0, 120)); }
};
const inside = (m, c) => m.box.l >= -1 && m.box.t >= -1 && m.box.r <= m.vw + 1 && m.box.b <= m.vh + 1 && (c.l + c.r) / 2 >= m.box.l - 2 && (c.l + c.r) / 2 <= m.box.r + 2;
const openChat = async (id) => {
  await M.eval(`document.querySelector('[data-chat-row="${id}"] button')?.click()`);
  await until(`chat ${id} in front`, () => M.eval(`(() => { const s = window.__idxTest.getState(); return s.activeSessionByProject[s.activeProjectId] === ${q(id)}; })()`), 15000);
  await sleep(600);
};

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const proj = await host.call('project.create', { path });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  // Two Claude chats on the fake driver's synthetic list (apps/host/src/sessions/fake-driver.ts FAKE_DEV_MODELS): one on Auto, one on an older version.
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  for (const [id, model, i] of [['chat-auto', null, 0], ['chat-older', 'fake-pro-3', 1]]) {
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, model, created_at, updated_at, last_event_at)
      VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?, ?)`).run(id, proj.id, `Model menu ${id}`, model, now - 90_000 - i, now - 90_000 - i, now - 1000 - i);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`${id}-u`, id, 'user', JSON.stringify([{ type: 'text', text: 'hello' }]), now - 60_000);
  }
  db.close();

  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await until('window ready', () => M.eval(`!!window.__idxTest && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]')`), LAUNCH_MS);
  await openProject(M, proj.id);
  await sleep(800);
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await until('sidebar chats', () => M.eval(`!!document.querySelector('[data-chat-row="chat-auto"]')`), 15000).catch(async () => {
    await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Expand alpha$/.test(b.getAttribute('aria-label') ?? ''))?.click()`);
  });

  for (const size of SIZES) {
    await run.main.eval(`__idxWindows.setBounds(${q(first.id)}, {x:0,y:0,width:${size.width},height:${size.height}})`);
    await sleep(800);
    await openChat('chat-auto');
    const c = await chip('model');
    const m = await openMenu('model');
    const live = m.rows.filter((r) => !r.disabled);
    check(`${size.name}: search field is the first item in the model menu`, /^Search models/.test(m.search?.ph ?? '') && m.search?.first === true, m.search);
    // The compact opening view lists the newest models first (fake-pro-5 before any older one) and offers "All models"; there is no More models row.
    const firstFive = live.findIndex((r) => /^fake-pro-5(?![\d.-])/.test(r.text));
    check(`${size.name}: opening view: newest first, an All models button, no More models row`, firstFive >= 0 && !live.some((r) => /^fake-pro-3(?![\d.-])/.test(r.text) && live.indexOf(r) < firstFive) && !live.some((r) => /^More models/.test(r.text)) && await M.eval(`!!document.querySelector('[data-model-tray] [data-switch-all]')`), live.map((r) => r.text.slice(0, 40)));
    const full = await expandAll();
    const fullLive = full.rows.filter((r) => !r.disabled);
    check(`${size.name}: All models: one list, older rows still there, no More models row`, fullLive.some((r) => /^fake-pro-5(?![\d.-])/.test(r.text)) && fullLive.some((r) => /^fake-pro-3(?![\d.-])/.test(r.text)) && !fullLive.some((r) => /^More models/.test(r.text)), fullLive.map((r) => r.text.slice(0, 40)));
    // The row stays the model's own id. A missing CLI description is left blank (nothing invented, including the old "no description from Claude" line).
    check(`${size.name}: a model with no CLI description stays the id, with nothing invented`, fullLive.some((r) => /^fake-pro-5$/.test(r.text.trim())) && !fullLive.some((r) => /no description from/.test(r.text)), fullLive.find((r) => /^fake-pro-5/.test(r.text)));
    check(`${size.name}: the menu is inside the window and over its chip`, inside(m, c), { box: m.box, chip: c, vw: m.vw, vh: m.vh });
    await snap(`model-menu-latest-${size.name}.png`);
    await M.eval(`document.querySelector('[data-model-search]').focus()`);
    await M.send('Input.insertText', { text: 'fake-pro-4' });
    await sleep(200);
    const filtered = await menu();
    check(`${size.name}: typing filters the list to the matching model`, filtered.rows.filter((r) => r.checked !== null).every((r) => /fake-pro-4/.test(r.text)) && filtered.rows.some((r) => /fake-pro-4/.test(r.text)) && !filtered.rows.some((r) => /fake-pro-5/.test(r.text)), filtered.rows.map((r) => r.text.slice(0, 40)));
    await snap(`model-menu-search-${size.name}.png`);
    await close();
    check(`${size.name}: Escape closes the menu and the cursor is back in the message box`, (await menu()) === null && await M.eval(`document.activeElement === document.querySelector('textarea[aria-label=Message]')`), await M.eval(`document.activeElement?.getAttribute('aria-label')`));

    // a chat already on an older model
    await openChat('chat-older');
    const oc = await chip('model');
    check(`${size.name}: older-model chat: the chip names its model`, oc?.label === 'Model: fake-pro-3', oc);
    const om = await openMenu('model');
    const row = om.rows.find((r) => /^fake-pro-3/.test(r.text) && r.checked === 'true');
    check(`${size.name}: older-model chat: its row is in the list, checked, tagged Older`, !!row && /Older/.test(row.text) && /^Search models/.test(om.search?.ph ?? ''), om.rows.map((r) => [r.text.slice(0, 30), r.checked]));
    await snap(`model-menu-older-${size.name}.png`);
    await close();

    // modes: four on the first page with an icon and a sentence; Auto under More modes; judge row is not a mode
    const mm = await openMenu('mode');
    const modeLive = mm.rows.filter((r) => r.checked !== null && !r.disabled).map((r) => r.text);
    // IDX-1406: four modes, one short line each, no More modes by default.
    check(`${size.name}: Mode menu: Ask first, Edits only, Plan only and Run without asking, and no More modes`, ['Ask first', 'Edits only', 'Plan only', GLOSSARY.bypass].every((l) => modeLive.some((t) => t.startsWith(l))) && !mm.rows.some((r) => r.text.startsWith('More modes')) && !modeLive.some((t) => t.startsWith('Auto') || t.startsWith("Don't ask")), modeLive.map((t) => t.slice(0, 40)));
    const modeRows = await M.eval(`(() => [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((e) => ({ text: (e.textContent || '').replace(/\\s+/g, ' ').trim(), checked: e.getAttribute('aria-checked'), cls: e.className, icon: !!e.querySelector('svg') })))()`);
    const modes = modeRows.filter((r) => r.checked !== null);
    const bypass = modeRows.find((r) => r.text.startsWith(GLOSSARY.bypass));
    const marked = modes.filter((r) => r.checked === 'true');
    const bypassIcon = await M.eval(`(() => { const e = [...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((x) => x.innerText.startsWith(${JSON.stringify(GLOSSARY.bypass)})); const svg = e?.querySelector('svg'); return svg ? svg.getAttribute('class') : ''; })()`);
    check(`${size.name}: each mode has an icon and a sentence; the current one is marked; Bypass keeps its shield and is not an error colour`, modes.every((r) => r.icon && r.text.length > 20) && marked.length === 1 && /shield/.test(bypassIcon) && !/text-error-foreground|text-danger/.test(bypass?.cls ?? '') && /never asks/.test(bypass?.text ?? '') && !/publishing/.test(bypass?.text ?? ''), { marked: marked.map((r) => r.text.slice(0, 24)), bypass: bypass?.cls, icon: bypassIcon });
    check(`${size.name}: Approve for me is not a permission mode`, modeRows.every((r) => !r.text.startsWith('Approve for me') || r.checked === null) && !modeRows.some((r) => r.text.startsWith('Approve for me') && r.checked !== null), modeRows.map((r) => r.text.slice(0, 24)));
    // IDX-1406: Auto and Don't ask come back under More modes only with Settings ▸ Advanced ▸ moreModesInMenu on.
    await close();
    await M.eval(`__idxTest.prefs.getState().update({ moreModesInMenu: true }); 0`);
    await openMenu('mode');
    await M.eval(`(() => { const more = [...document.querySelectorAll('[role=menuitem]')].find((e) => e.innerText.startsWith('More modes')); more?.click(); })()`);
    await sleep(300);
    const modeSub = await menu();
    check(`${size.name}: More modes holds Auto, tagged as approving on its own, and Don't ask`, !!modeSub && modeSub.rows.some((r) => /^Auto/.test(r.text) && /Approves on its own/.test(r.text)) && modeSub.rows.some((r) => r.text.startsWith("Don't ask")), modeSub?.rows?.map((r) => r.text.slice(0, 40)));
    check(`${size.name}: Mode menu is inside the window`, inside(mm, await chip('mode')), mm.box);
    await M.eval(`__idxTest.prefs.getState().update({ moreModesInMenu: false }); 0`);
    await snap(`mode-menu-${size.name}.png`);
    await close();
  }

  // pick an older model from More: the chat's model changes
  await run.main.eval(`__idxWindows.setBounds(${q(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await sleep(500);
  await openChat('chat-auto');
  await openMenu('model');
  await M.eval(`(() => { const s = document.querySelector('[data-model-search]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(s, 'fake-pro-4'); s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(300);
  await M.eval(`[...document.querySelectorAll('[data-model-tray] [role=option]')].find((e) => /^fake-pro-4(?![\\d.-])/.test(e.innerText))?.click()`);
  const picked = await until('model stored', async () => { const s = await host.call('session.get', { id: 'chat-auto' }).catch(() => null); return s?.model === 'fake-pro-4' ? s : (await M.eval(`window.__idxTest.getState().sessions['chat-auto']?.model`)) === 'fake-pro-4'; }, 10000).catch(() => false);
  check('picking a filtered older model sets the chat\'s model', !!picked && (await chip('model'))?.label === 'Model: fake-pro-4', await chip('model'));

  // Settings off: one flat list
  await M.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') ?? '{}'); p.latestModelsFirst = false; localStorage.setItem('idx.prefs', JSON.stringify(p)); window.dispatchEvent(new StorageEvent('storage', { key: 'idx.prefs', newValue: JSON.stringify(p) })); return true; })()`);
  await M.send('Page.reload', {});
  await until('window ready again', () => M.eval(`!!window.__idxTest && !!document.querySelector('[data-home-page], [data-projects-page], [data-placement]')`), LAUNCH_MS);
  await openProject(M, proj.id);
  await openChat('chat-auto');
  await openMenu('model');
  const flat = await expandAll();
  check('Latest models first Off: one flat list, search still there, no More row, older rows in place', !flat.labels.includes('Latest') && /^Search models/.test(flat.search?.ph ?? '') && !flat.rows.some((r) => /^More models/.test(r.text)) && flat.rows.some((r) => /^fake-pro-3(?![\d.-])/.test(r.text)), { labels: flat.labels, n: flat.rows.length });
  await close();
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* closed */ }
  if (run) await run.close().catch(() => {});
  await settled(run);
  const left = killLeftovers(DIR);
  check('quit: no process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'modelmenu-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
