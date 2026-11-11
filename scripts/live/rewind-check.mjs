#!/usr/bin/env node
// Rewind live check (ticket 227): run before a release that touches Rewind, checkpoints or the transcript's prompt rows, after `pnpm build`.
//
//   node scripts/live/rewind-check.mjs      (pnpm live:rewind)
//
// Hidden scratch IDX Dev (fake driver with real file checkpoints: IDX_FAKE_CHECKPOINTS=1, scratch data dir and HOME, CDP only;
// never the user's data, Keychain or screen). Real files in a scratch project: the fake agent "edits" notes.txt in a second
// turn; then through the real UI:
//   "Rewind to here" on that prompt -> panel next to it (inside the window), dry-run lists notes.txt, the not-tracked warning and
//   the ~30 day note, conversation only is the default and nothing destructive is -> Restore code only -> the file's bytes are
//   the original again -> a record row in the chat, panel closed, focus back in the message box;
//   Esc Esc in the empty idle message box opens the prompt list; Esc closes it and focus stays in the box.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, sleep, until, openProject, revealChatRow, livePorts } from './lib.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'idx-rewind-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_CHECKPOINTS: '1' });
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const file = join(path, 'notes.txt');
  writeFileSync(file, 'original\n');
  const alpha = await host.call('project.create', { path });
  const s = await host.call('session.create', { projectId: alpha.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s.id, input: { text: 'first question' } });
  await host.call('session.send', { id: s.id, input: { text: 'edit notes.txt' } });
  const users = await until('two prompts', async () => {
    const m = (await host.call('session.messages', { id: s.id, limit: 100 })).messages.filter((x) => x.role === 'user');
    return m.length === 2 && m.every((x) => x.checkpointId) ? m : null;
  }, 15000);
  const edited = await until('file edited', () => { const t = readFileSync(file, 'utf8'); return /fake edit/.test(t) ? t : null; }, 10000).catch(() => null);
  check('setup: the fake agent edited notes.txt (bytes changed)', !!edited, edited);

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openProject(C, alpha.id);
  await revealChatRow(C, s.id);
  await until('prompt rows', () => C.eval(`document.querySelectorAll('[data-prompt-id]').length === 2`), 10000);
  const target = users[1].id;
  const q = (sel) => C.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);

  // 1. Restore to here lives in each prompt's Message actions menu (the old rewind-here button left the row).
  check('every prompt row has Message actions', await C.eval(`document.querySelectorAll('[data-prompt-id] [data-testid=prompt-menu]').length === 2`));
  const menusHaveRestore = await C.eval(`(async () => {
    const rows = [...document.querySelectorAll('[data-prompt-id]')];
    for (const row of rows) {
      row.querySelector('[data-testid=prompt-menu]')?.click();
      await new Promise((r) => setTimeout(r, 50));
      const item = [...document.querySelectorAll('[role=menuitem]')].find((e) => /Restore to here/.test(e.innerText));
      if (!item) return false;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
    }
    return true;
  })()`);
  check('every prompt row has Restore to here', menusHaveRestore === true);
  await C.eval(`document.querySelector('[data-prompt-id="${target}"] [data-testid=prompt-menu]').click()`);
  await until('restore item', () => C.eval(`[...document.querySelectorAll('[role=menuitem]')].some((e) => /Restore to here/.test(e.innerText))`), 5000);
  await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((e) => /Restore to here/.test(e.innerText)).click()`);
  await until('panel', () => C.eval(`!!document.querySelector('[data-testid=rewind-panel] [data-testid=rewind-preview]')`), 10000);
  const panel = await q('[data-testid=rewind-panel]');
  check('panel lists the file the dry run would restore', /notes\.txt/.test(panel ?? ''), panel);
  check('panel warns what is not undone and the ~30 day retention', /Not undone/.test(panel ?? '') && /about 30 days/.test(panel ?? ''), panel);
  const geo = await C.eval(`(() => { const p = document.querySelector('[data-testid=rewind-panel]').getBoundingClientRect(); const r = document.querySelector('[data-prompt-id="${target}"]').getBoundingClientRect(); return { top: p.top, bottom: p.bottom, left: p.left, right: p.right, rowTop: r.top, rowBottom: r.bottom, w: innerWidth, h: innerHeight }; })()`);
  check('panel is inside the window', geo.top >= 0 && geo.bottom <= geo.h && geo.left >= 0 && geo.right <= geo.w, geo);
  check('panel sits next to the prompt (under or above it, never over it)', geo.top >= geo.rowBottom - 1 || geo.bottom <= geo.rowTop + 1, geo);
  const def = await C.eval(`[...document.querySelectorAll('[data-testid=rewind-panel] [data-mode]')].map((r) => ({ m: r.dataset.mode, on: r.checked === true }))`);
  check('safe default only: conversation is selected, code and both are not', def.find((d) => d.on)?.m === 'conversation' && def.filter((d) => d.on).length === 1, def);

  // 2. Restore code only -> the original bytes come back
  await C.eval(`document.querySelector('[data-testid=rewind-panel] [data-mode=code]').click()`);
  await C.eval(`document.querySelector('[data-testid=rewind-confirm]').click()`);
  const back = await until('bytes restored', () => (readFileSync(file, 'utf8') === 'original\n' ? true : null), 10000).catch(() => false);
  check('code only: notes.txt is byte-for-byte the original', back, readFileSync(file, 'utf8'));
  check('panel closed and the message box has the keyboard', await until('closed', () => C.eval(`!document.querySelector('[data-testid=rewind-panel]') && document.activeElement?.getAttribute('aria-label') === 'Message'`), 5000).catch(() => false));
  const note = await until('record', () => q('[data-notice=rewind]'), 8000).catch(() => null);
  check('the chat records it ("Restored files to before …")', /Restored files to before “edit notes\.txt”/.test(note ?? ''), note);
  const kept = await host.call('session.messages', { id: s.id, limit: 100 });
  check('nothing deleted: both prompts and their answers are still in the chat', kept.messages.filter((m) => m.role === 'user').length === 2, kept.messages.length);

  // 3. Esc Esc on the empty idle message box -> the prompt list; Esc closes
  await C.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  const esc = () => C.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await esc(); await sleep(80); await esc();
  const picker = await until('prompt list', () => C.eval(`!!document.querySelector('[data-testid=rewind-panel] [role=listbox]')`), 5000).catch(() => false);
  check('Esc Esc opens the prompt list', picker);
  await C.eval(`document.querySelector('[data-testid=rewind-panel]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  check('Esc closes it; focus is back in the box', await until('closed', () => C.eval(`!document.querySelector('[data-testid=rewind-panel]') && document.activeElement?.getAttribute('aria-label') === 'Message'`), 5000).catch(() => false));
  host.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 400));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
