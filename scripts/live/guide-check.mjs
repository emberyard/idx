#!/usr/bin/env node
// ticket 205: Help ▸ Guide (hidden scratch window, CDP only).
//   node scripts/live/guide-check.mjs [outDir]
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-guide-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-guide-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();

const key = async (c, k, code, vk, modifiers = 0) => {
  await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const guideOpen = (c) => c.eval(`!!document.querySelector('[data-testid="in-app-guide"]')`);

let run;
try {
  run = await launch(DIR, PORTS);
  const win = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const c = await rendererFor(PORTS, win.id);
  await until('window painted', () => c.eval(`document.body?.innerText?.length > 0`), 20000);
  await skipIntro(c);
  const clickHelp = () => run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const help = Menu.getApplicationMenu().items.find((i) => i.role === 'help'); const it = help.submenu.items.find((i) => i.label === 'Guide'); it.click(); return it.label; })()`);
  let helped = await clickHelp();
  let opened = await until('help→guide', () => guideOpen(c), 4000).catch(() => false);
  if (!opened) { helped = await clickHelp(); opened = await until('help→guide retry', () => guideOpen(c), 8000).catch(() => false); }
  check('Help ▸ Guide opens the guide', helped === 'Guide' && opened, helped);
  const topics = await c.eval(`[...document.querySelectorAll('[data-guide-topic]')].map((s) => ({ id: s.getAttribute('data-guide-topic'), keys: [...s.querySelectorAll('[data-keys]')].map((r) => r.getAttribute('data-keys')), shown: [...s.querySelectorAll('kbd')].map((k) => k.textContent) }))`);
  check('eight topics', topics.length === 8, topics.map((t) => t.id));
  const keyed = topics.filter((t) => t.keys.length > 0);
  check('keyed topics show the registry combo, not the raw word mod', keyed.length >= 5 && keyed.every((t) => t.keys.length === t.shown.length && t.shown.every((g) => g && !g.includes('mod+'))), keyed.map((t) => t.shown));
  await c.shot(join(OUT, 'guide.png'));

  const openedSettings = await c.eval(`(() => { const b = document.querySelector('[data-guide-topic="approvals"] button'); if (!b) return false; b.click(); return true; })()`);
  check('approvals topic opens Settings', openedSettings && (await until('settings', () => c.eval(`document.querySelector('[data-settings-page-title]')?.textContent ?? ''`), 8000).then((t) => /Trust/.test(t)).catch(() => false)));
  await c.shot(join(OUT, 'settings.png'));

  await key(c, 'Escape', 'Escape', 27);
  await sleep(300);
  await key(c, 'k', 'KeyK', 75, 4);
  await until('palette', () => c.eval(`!!document.querySelector('[role="dialog"] input')`), 5000);
  await c.eval(`(() => { const i = document.querySelector('[role="dialog"] input'); i.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Guide'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(400);
  const row = await c.eval(`[...document.querySelectorAll('[role="option"]')].map((o) => o.textContent).find((t) => t === 'Guide' || t.startsWith('Guide')) ?? null`);
  check('command palette lists Guide', row === 'Guide' || (row ?? '').startsWith('Guide'), row);
  await key(c, 'Enter', 'Enter', 13);
  check('palette opens the guide', await until('palette→guide', () => guideOpen(c), 5000).catch(() => false));
  await key(c, 'Escape', 'Escape', 27);

  await key(c, ',', 'Comma', 188, 4);
  await until('settings', () => c.eval(`!!document.querySelector('[data-testid="settings-nav"]')`), 8000);
  await c.eval(`(() => { const a = document.querySelector('[data-testid="settings-nav-advanced"]'); if (a && a.getAttribute('aria-expanded') !== 'true') a.click(); })()`);
  await until('about entry', () => c.eval(`!!document.querySelector('[data-testid="settings-nav-about"]')`), 4000);
  const about = await c.eval(`(() => { const b = document.querySelector('[data-testid="settings-nav-about"]'); if (!b) return false; b.click(); return true; })()`);
  await until('about page', () => c.eval(`document.querySelector('[data-settings-page-title]')?.textContent === 'About'`), 8000);
  const fromSettings = await c.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Guide'); if (!b) return false; b.click(); return true; })()`);
  check('Settings ▸ About opens the guide', about && fromSettings && (await until('settings→guide', () => guideOpen(c), 5000).catch(() => false)));
  await c.shot(join(OUT, 'from-settings.png'));
} catch (e) {
  log('FAIL', e instanceof Error ? e.stack : e);
  process.exitCode = 1;
} finally {
  await run?.close();
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? 'ALL PASS' : `${failed.length} FAILED`, JSON.stringify(list.map((r) => r.name)));
  if (failed.length > 0) process.exitCode = 1;
}
