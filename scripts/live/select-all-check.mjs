#!/usr/bin/env node
// IDX-1247 ⌘A check (live, hidden, scratch): run after `pnpm build`.
//
//   node scripts/live/select-all-check.mjs [outDir]      (pnpm live:selectall)
//
// Hidden scratch IDX Dev (fresh data dir and HOME, fake driver, CDP only; never the user's data or Keychain).
//   0. Edit ▸ Select All is the native role, once (no custom item that round-trips through the page).
// A hidden window is never the key window, so the menu's own ⌘A cannot reach it. Each field is checked in the two halves that make ⌘A work:
// ⌘A pressed in the page is not swallowed by the app (so macOS hands it to the menu), and the role's action selects exactly that field's text:
//   1. the message box;
//   2. a single-line field, a multi-line box and an editable block placed on the page.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-selectall-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-selectall-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

/** The selected text right now, for a form field or for the page. */
const SELECTED = `(() => { const a = document.activeElement; if (a && 'selectionStart' in a && a.selectionStart !== null) return a.value.slice(a.selectionStart, a.selectionEnd); return String(window.getSelection()); })()`;

let run;
try {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const menu = await run.main.eval('__idxWindows.selectAllMenu()');
  check('Edit ▸ Select All is the native role, exactly once', menu.length === 1 && menu[0].role?.toLowerCase() === 'selectall', menu);
  await M.eval(`(() => { window.__saPrevented = null; window.addEventListener('keydown', (e) => { if (e.metaKey && e.key.toLowerCase() === 'a') window.__saPrevented = e.defaultPrevented; }); return true; })()`);
  const cmdA = async () => {
    await M.eval(`window.getSelection()?.removeAllRanges(); window.__saPrevented = null; (() => { const a = document.activeElement; if (a && 'setSelectionRange' in a) a.setSelectionRange(a.value.length, a.value.length); })()`);
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 4 });
    const swallowed = await M.eval('window.__saPrevented');
    const ran = await run.main.eval(`__idxWindows.selectAllIn(${JSON.stringify(first.id)})`);
    await sleep(300);
    return { swallowed, ran };
  };

  // 1. The message box (New chat opens with one).
  await M.eval(`document.querySelector('[data-new-chat-page]') ? true : (window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', metaKey: true, bubbles: true })), true)`);
  const box = await until('message box', () => M.eval(`!!document.querySelector('textarea')`), 15000).catch(() => false);
  if (box) {
    const text = 'select every word of this message';
    await M.eval(`(() => { const t = document.querySelector('textarea'); t.focus(); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(text)}); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const r = await cmdA();
    const got = await M.eval(SELECTED);
    check('⌘A in the message box reaches the menu and selects its whole text', r.swallowed === false && r.ran && got === text, { ...r, got });
  } else check('⌘A in the message box selects its whole text', false, 'no message box on screen');

  // 2. Every kind of editable field.
  await M.eval(`(() => {
    const host = document.createElement('div'); host.id = 'idx-selectall-fixture'; host.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99999;background:Canvas';
    host.innerHTML = '<p>Text outside the fields that must not be selected.</p><input id="sa-input" value="one line of text"><textarea id="sa-area">first line\\nsecond line</textarea><div id="sa-edit" contenteditable="true">an editable block</div>';
    document.body.append(host); return true;
  })()`);
  for (const [id, want, what] of [['sa-input', 'one line of text', 'a single-line field'], ['sa-area', 'first line\nsecond line', 'a multi-line box'], ['sa-edit', 'an editable block', 'an editable block']]) {
    await M.eval(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.focus(); if (!('setSelectionRange' in e)) { const r = document.createRange(); r.selectNodeContents(e); r.collapse(false); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); } return document.activeElement === e; })()`);
    const r = await cmdA();
    const got = await M.eval(SELECTED);
    check(`⌘A in ${what} reaches the menu and selects exactly its own text`, r.swallowed === false && r.ran && got === want, { ...r, got });
  }
  await M.shot(join(OUT, 'select-all-final.png')).catch(() => {});
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  if (run) await run.close().catch(() => {});
  writeFileSync(join(OUT, 'select-all-check-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
