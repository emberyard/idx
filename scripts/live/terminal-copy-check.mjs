#!/usr/bin/env node
// ticket 304 terminal copy check (live, hidden scratch IDX Dev, CDP only, fake CLI scripts/live/fake-copy-output.mjs, no model):
//   node scripts/live/terminal-copy-check.mjs [outDir]    (after `pnpm build`)
// 1. a terminal tab printing coloured output, a box-drawing table, a line the terminal wraps and a fake key: the Copy…
//    button's "Last 500 lines" / "Whole scrollback" put exactly the expected PLAIN text on the clipboard (no ANSI, box-drawing kept,
//    the wrapped line joined), with a toast naming the counts and the one-line secrets notice; ⌘⇧O does the same; ⌘K lists it;
// 2. a TUI-like tab (alternate screen, mouse reporting): "Visible screen only" is the TUI's screen, the Option-drag hint shows,
//    the whole copy is the shell line then the screen;
// 3. Select all + "Current selection" copies the text; 4. a 60,000-line flood: the copy is whole, says the terminal dropped older
//    lines, and the page keeps painting (longest frame gap while copying); 5. a fake `claude` as a terminal chat: Chat menu ▸ Copy session as
//    Markdown (whole / last answer / last turns), ⌥⌘O, built from the CLI's own transcript the moment an answer lands.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';
import { ALT_SCREEN, EXPECTED } from './fake-copy-output.mjs';
import { SESSION_COPY } from '../../packages/protocol/src/config.ts';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-termcopy-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termcopy-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const CLI = join(ROOT, 'scripts/live/fake-copy-output.mjs');
const { list, check } = results();
// A fake `claude` first on the login shell's PATH (never signs in, never calls a model; it writes a real-format transcript).
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'scripts/live/fake-claude.mjs')}" "$@"\n`);
chmodSync(join(BIN, 'claude'), 0o755);
for (const rc of ['.zshenv', '.zprofile', '.zshrc']) writeFileSync(join(DIR, 'home', rc), `export PATH="${BIN}:$PATH"\n`);
const SAVED = join(DIR, 'saved');
const ENV = { IDX_TEST_SAVE_DIR: SAVED, FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const ALT = 1, META = 4, SHIFT = 8;
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const key = async (c, k, code, vk, modifiers = 0) => {
  await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const ready = (c) => until('window ready', () => c.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^=Starting]')`), 30000);

let run;
let W;
try {
  run = await launch(DIR, PORTS, ENV);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  W = await rendererFor(PORTS, first.id);
  await ready(W);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await act(W, `a.openProject(${JSON.stringify(project.id)})`);
  const d = (await run.main.eval('__idxWindows.displays()'))[0].workArea;
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, ${JSON.stringify({ x: d.x + 40, y: d.y + 40, width: 1300, height: 900 })})`);
  await sleep(500);
  // Records what the app writes to the clipboard (plain strings only: writeText) and every toast it shows.
  await W.eval(`window.__clip = []; navigator.clipboard.writeText = (t) => { window.__clip.push(t); return Promise.resolve(); }; window.__toasts = []; new MutationObserver(() => { for (const t of document.querySelectorAll('[role=status], [role=alert]')) { const x = t.textContent; if (x && !window.__toasts.includes(x)) window.__toasts.push(x); } }).observe(document.body, { childList: true, subtree: true, characterData: true }); true`);
  const clip = () => W.eval('window.__clip.slice()');
  const lastClip = async () => (await clip()).at(-1) ?? null;
  const toasts = () => W.eval('window.__toasts.slice()');
  const clickTab = (n) => W.eval(`(() => { const t = document.querySelectorAll('[role=tablist][aria-label=Terminals] [role=tab]')[${n}]; t?.click(); return !!t; })()`);

  // The fake CLI is the terminal's own command (no shell line echoed, no prompt): the output is exactly what it prints.
  const addTab = async (id, args) => {
    const launch = { type: 'command', file: process.execPath, args: [CLI, ...args.split(' ').filter(Boolean)] };
    await host.call('terminal.open', { terminalId: id, projectId: project.id, cwd: path, cols: 80, rows: 24, launch });
    await W.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, [${JSON.stringify(project.id)}]: [...(s.terminals[${JSON.stringify(project.id)}] ?? []), { id: ${JSON.stringify(id)}, launch: ${JSON.stringify(launch)} }] }, rightPanel: { open: true, tab: 'terminal' } }))`);
  };
  const screenHas = (id, text) => until(`screen has ${text}`, async () => (await W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`))?.lines.some((l) => l.includes(text)), 20000);
  const pick = async (label) => {
    await W.eval(`[...document.querySelectorAll('[data-testid=terminal-copy]')].find((b) => b.offsetParent !== null).click()`);
    await until('copy menu', () => W.eval(`!!document.querySelector('[role=menu]')`), 5000);
    const ok = await W.eval(`(() => { const i = [...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.startsWith(${JSON.stringify(label)})); if (i) i.click(); return !!i; })()`);
    return ok;
  };

  // 1. plain output
  await addTab('copy-plain', '');
  await screenHas('copy-plain', 'done');
  await until('toolbar ready', () => W.eval(`[...document.querySelectorAll('[data-testid=terminal-copy]')].some((b) => b.offsetParent !== null && !b.disabled)`), 10000);
  check('the terminal has a Copy… button above it (named, keyboard-reachable, opens a menu)', await W.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=terminal-copy]')].find((x) => x.offsetParent !== null); return !!b && b.getAttribute('aria-haspopup') === 'menu' && b.textContent.includes('Copy…') && b.tabIndex >= 0; })()`));
  await W.shot(join(OUT, 'toolbar.png'));
  check('menu pick: Last 500 lines', await pick('Last 500 lines'));
  await until('clipboard written', async () => (await clip()).length >= 1, 8000);
  let text = await lastClip();
  const want = EXPECTED.join('\n');
  check('last 500 lines == the exact plain text (ANSI gone, box-drawing kept, wrapped line joined)', text === want, text === want ? undefined : { got: text });
  const t1 = (await toasts()).join(' | ');
  check('toast names what was copied with line and character counts', /Copied last 500 lines/.test(t1) && new RegExp(`${EXPECTED.length} lines · ${want.length} characters`).test(t1), t1);
  check('toast shows the secrets notice (the output has a key-looking value) and the text is not altered', t1.includes('This may contain secrets: check before sharing') && text.includes('AKIAIOSFODNN7EXAMPLE'));
  // Save as file… (the native dialog is skipped by IDX_TEST_SAVE_DIR in the scratch app)
  check('menu pick: Save as file…', await pick('Save as file…'));
  const saved = await until('saved file with the text', () => existsSync(SAVED) && readdirSync(SAVED).find((f) => /^terminal-output-\d{8}-\d{6}\.txt$/.test(f) && readFileSync(join(SAVED, f), 'utf8').length > 0), 8000).catch(() => null);
  check('Save as file… wrote the whole scrollback as a .txt (same plain text)', !!saved && readFileSync(join(SAVED, saved), 'utf8') === want, saved);
  await until('save toast', async () => (await toasts()).some((t) => /Saved terminal output/.test(t)), 5000).catch(() => null);
  check('the save toast names the file', (await toasts()).some((t) => /Saved terminal output/.test(t) && /terminal-output-/.test(t)), await toasts());
  await W.eval(`window.__clip.length = 0`);
  await pick('Whole scrollback');
  await until('clipboard written (whole)', async () => (await clip()).length >= 1, 8000);
  text = await lastClip();
  check('whole scrollback is the same text', text === want && !/\u001b/.test(text), text.slice(0, 120));
  await W.eval(`window.__clip.length = 0`);
  await key(W, 'o', 'KeyO', 79, META | SHIFT);
  await until('clipboard written (⌘⇧O)', async () => (await clip()).length >= 1, 8000);
  check('⌘⇧O copies the whole scrollback of the terminal in front', (await lastClip()) === want);
  await W.eval(`window.__clip.length = 0`);
  await key(W, 'k', 'KeyK', 75, META);
  await until('palette', () => W.eval(`!!document.querySelector('[role=dialog] input')`), 5000);
  await W.eval(`(() => { const i = document.querySelector('[role=dialog] input'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Copy terminal output'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(500);
  const opts = await W.eval(`[...document.querySelectorAll('[role=option]')].map((o) => o.textContent)`);
  check('⌘K lists "Copy terminal output" with ⌘⇧O', opts.some((o) => o.startsWith('Copy terminal output') && o.includes('⌘⇧O')), opts);
  await key(W, 'Escape', 'Escape', 27);

  // 3. select all + current selection
  await sleep(300);
  await pick('Select all');
  await sleep(300);
  await W.eval(`window.__clip.length = 0`);
  await pick('Current selection');
  await until('clipboard written (selection)', async () => (await clip()).length >= 1, 8000);
  text = await lastClip();
  check('Select all then Current selection copies the terminal text (plain, line ends kept)', text.includes(EXPECTED[0]) && text.includes('│ index.ts │ 120   │') && text.includes(EXPECTED[6]) && !/\u001b/.test(text), text.slice(0, 160));

  // 2. TUI-like (alternate screen, mouse reporting)
  await addTab('copy-alt', '--alt');
  await screenHas('copy-alt', 'footer prompt >');
  await clickTab(1);
  await until('alt tab shown', () => W.eval(`window.__idxTerm.inspect('copy-alt')?.attached === true`), 8000);
  const hintShown = await until('select hint shows (the program has the mouse)', () => W.eval(`[...document.querySelectorAll('[data-testid=terminal-select-hint]')].some((h) => h.offsetParent !== null && h.textContent.includes('Option-drag'))`), 8000).then(() => true, () => false);
  check('the Option-drag select hint shows while the program has the mouse', hintShown && await W.eval(`[...document.querySelectorAll('[data-testid=terminal-select-hint]')].some((h) => h.offsetParent !== null && h.textContent.includes('Option-drag'))`));
  // IDX-1247: ⌘A with the focus in a terminal selects its whole scrollback (the terminal's own key handler, which also stops the native Edit ▸ Select All
  // from running on the hidden input). Edit ▸ Select All itself is now the native role, so it carries the shortcut for every other field.
  await W.eval(`[...document.querySelectorAll('[data-testid=terminal-view] .xterm-helper-textarea')].find((t) => t.offsetParent !== null || t.closest('[data-testid=terminal-view]')?.offsetParent !== null)?.focus()`);
  const menuRole = await run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const edit = Menu.getApplicationMenu().items.find((i) => i.label === 'Edit'); const it = edit.submenu.items.find((i) => i.role === 'selectAll' || i.label === 'Select All'); return { role: it?.role ?? null, n: edit.submenu.items.filter((i) => i.role === 'selectAll' || i.label === 'Select All').length }; })()`).catch((e) => ({ error: String(e) }));
  await key(W, 'a', 'KeyA', 65, META);
  await sleep(500);
  await W.eval(`window.__clip.length = 0`);
  await pick('Current selection');
  await until('clipboard (select all)', async () => (await clip()).length >= 1, 8000).catch(() => null);
  check('⌘A in a terminal selects the whole scrollback (Edit ▸ Select All is the one native role)', menuRole.n === 1 && /^selectall$/i.test(menuRole.role ?? '') && (await lastClip() ?? '').includes('TUI header') && (await lastClip() ?? '').includes('footer prompt >'), { menuRole, got: await lastClip() });
  await W.eval(`window.__clip.length = 0`);
  await pick('Visible screen only');
  await until('clipboard (alt screen)', async () => (await clip()).length >= 1, 8000);
  text = await lastClip();
  check('visible screen only == the TUI screen', text === ALT_SCREEN.join('\n').replace(/\n+$/, ''), text);
  await W.eval(`window.__clip.length = 0`);
  await pick('Whole scrollback');
  await until('clipboard (alt whole)', async () => (await clip()).length >= 1, 8000);
  text = await lastClip();
  check('whole scrollback = shell history, then the TUI screen', text.includes('shell history line\nTUI header\nbody line one'), text);
  await W.shot(join(OUT, 'alt.png'));

  // 4. flood
  await addTab('copy-flood', '--flood');
  await clickTab(2);
  await screenHas('copy-flood', 'flood end');
  await W.eval(`window.__clip.length = 0; window.__gap = 0; (function f(last) { requestAnimationFrame((t) => { if (last) window.__gap = Math.max(window.__gap, t - last); f(t); }); })(0); true`);
  const t0 = Date.now();
  await pick('Whole scrollback');
  await until('clipboard (flood)', async () => (await clip()).length >= 1, 30000);
  const ms = Date.now() - t0;
  const gap = await W.eval('window.__gap');
  text = await lastClip();
  const lines = text.split('\n');
  check('flood: the copy ends at "flood end" and has no ANSI', lines.at(-1) === 'flood end' && !/\u001b/.test(text), lines.slice(-2));
  check('flood: toast says the terminal had dropped older lines', (await toasts()).some((t) => /only keeps its last 5,000 lines/.test(t)));
  log(`flood copy: ${lines.length} lines, ${text.length} chars, ${ms} ms, longest frame gap ${Math.round(gap)} ms`);
  check('flood: the page keeps painting while it copies (longest frame gap under 250 ms)', gap < 250, { gap });
  await W.shot(join(OUT, 'flood.png'));

  // 5. Copy session as Markdown, from the CLI's own transcript (fake claude in the chat column as a terminal)
  await W.eval(`window.__idxTest.setState({ rightPanel: { open: false, tab: 'files' } })`);
  await act(W, `a.newTerminalChat().then(() => a.startClaudeTerminal())`); // IDX-423: the first call opens the Start card; the second is Start
  const chatTerm = await until('chat terminal', () => W.eval(`document.querySelector('[data-testid=chat-terminal]')?.getAttribute('data-terminal-id') ?? null`), 30000);
  await screenHas(chatTerm, '>');
  const say = async (t, reply) => { await host.call('terminal.write', { terminalId: chatTerm, data: `${t}\r` }); await screenHas(chatTerm, reply); };
  await say('first question', 'reply to: first question');
  const chatMenu = async (...labels) => {
    await W.eval(`(() => { const b = [...document.querySelectorAll('button[aria-label="More chat actions"]')].filter((x) => x.offsetParent !== null).at(-1); if (b) b.click(); return !!b; })()`);
    await until('chat menu', () => W.eval(`!!document.querySelector('[role=menu]')`), 5000);
    for (const l of labels) {
      const ok = await W.eval(`(() => { const i = [...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.startsWith(${JSON.stringify(l)})); if (i) i.click(); return !!i; })()`);
      if (!ok) return false;
      await sleep(250);
    }
    return true;
  };
  const sessionMd = async (...labels) => {
    await W.eval(`window.__clip.length = 0`);
    const ok = await chatMenu(...labels);
    await until(`clipboard (${labels.join(' > ')})`, async () => (await clip()).length >= 1, 10000).catch(() => null);
    return ok ? await lastClip() : null;
  };
  // ticket 632: Copy session as Markdown sits under the chat menu's Copy ▸ group.
  let md = await sessionMd('More', 'Copy', SESSION_COPY.copy.menuLabel, SESSION_COPY.copy.whole);
  check('Terminal view: Copy session as Markdown ▸ Whole session = the conversation from the CLI transcript', /^# .+\n\n## You\n\nfirst question\n\n## Claude\n\nreply to: first question\n$/.test(md ?? ''), md);
  await say('second question', 'reply to: second question');
  md = await sessionMd('More', 'Copy', SESSION_COPY.copy.menuLabel, SESSION_COPY.copy.lastAnswer);
  check('Last answer == the answer that has just landed (the CLI transcript is read at that moment)', md === 'reply to: second question', md);
  md = await sessionMd('More', 'Copy', SESSION_COPY.copy.menuLabel, SESSION_COPY.copy.lastTurns(1));
  check('Last turn = the second prompt and its answer only', /## You\n\nsecond question\n\n## Claude\n\nreply to: second question\n$/.test(md ?? '') && !md.includes('first question'), md);
  md = await sessionMd('More', 'Copy', SESSION_COPY.copy.menuLabel, SESSION_COPY.copy.lastTurns(3));
  check('Last 3 turns holds both turns', (md ?? '').includes('first question') && (md ?? '').includes('second question'), md);
  await W.eval(`window.__clip.length = 0`);
  await key(W, 'o', 'KeyO', 79, META | ALT);
  await until('clipboard (⌥⌘O)', async () => (await clip()).length >= 1, 10000).catch(() => null);
  check('⌥⌘O copies the whole session as Markdown', /first question[\s\S]*second question/.test((await lastClip()) ?? ''), await lastClip());
  check('the session toast says what was copied', (await toasts()).some((t) => /Copied session as Markdown/.test(t)));
  await W.eval(`document.querySelector('button[aria-label="More chat actions"]').click()`);
  await until('chat menu again', () => W.eval(`!!document.querySelector('[role=menu]')`), 5000);
  await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim() === 'More')?.click()`);
  await sleep(200);
  await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim() === 'Copy')?.click()`);
  await until('copy terminal output', () => W.eval(`[...document.querySelectorAll('[role=menuitem]')].some((m) => m.textContent.startsWith('Copy terminal output'))`), 4000);
  check('Chat menu ▸ Copy in Terminal view also offers Copy terminal output', await W.eval(`[...document.querySelectorAll('[role=menuitem]')].some((m) => m.textContent.startsWith('Copy terminal output'))`));
  await W.shot(join(OUT, 'chat-menu.png'));
  await key(W, 'Escape', 'Escape', 27);
  host.close();
} catch (e) {
  log('ERROR', e.stack ?? e);
  check('harness ran to the end', false, String(e.message ?? e).slice(0, 300));
  try { await W?.shot(join(OUT, 'error.png')); } catch { /* gone */ }
} finally {
  W?.close();
  await run?.close().catch(() => {});
}
const failed = list.filter((r) => !r.ok);
log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length ? 1 : 0);
