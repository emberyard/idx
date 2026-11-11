#!/usr/bin/env node
// Run shell blocks from chat (IDX-541): live, hidden scratch IDX Dev, seeded chats of every CLI, a REAL zsh in the terminal tabs
// (scratch HOME, no rc files), CDP only. Nothing destructive ever runs: only `echo`, `sleep` and a harmless long script. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh runshell pnpm live:runshell [outDir] [--shots]
//
// Checks: Run / Paste only on shell blocks (all five CLIs' chats); Run opens a Terminal tab in the project folder when there is none and
// the command's output appears; a multi-line block is one pasted block (Paste leaves it unrun, Run runs it); a risky block asks first and
// shows the exact text (Cancel / Esc send nothing, sudo is never confirmed here); a long block asks once, then the same kind runs at once;
// a busy shell is never typed into (a new tab is used); the note says where it went and Show focuses that tab; ⌥⌘R runs the last shell
// block; Settings can switch Run off and Reset puts it back. `--shots` writes 1440x900 pictures (light and dark) of a block with Run and of
// the confirm to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, killLeftovers, launch, log, openProject, livePorts, rendererFor, results, settled, sleep, until } from './lib.mjs';

const args = process.argv.slice(2);
const SHOTS = args.includes('--shots');
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-runshell-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-runshell-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const { list, check } = results();

const LONG = (tag) => Array.from({ length: 11 }, (_, i) => `echo ${tag}-${i + 1}`).join('\n');
const ANSWER = [
  'Three ways to check it.', '',
  '```bash', 'echo runblock-ok', '```', '',
  '```ts', 'const notShell = 1;', '```', '',
  '```bash', 'echo multi-one', 'echo multi-two', '```', '',
  '```bash', 'sudo echo never-confirmed', '```', '',
  '```bash', LONG('longa'), '```', '',
  '```console', '$ echo prompt-stripped', 'prompt-stripped', '```', '',
  '```bash', 'sleep 25', '```', '',
  '```bash', LONG('longb'), '```',
].join('\n');
const KINDS = ['claude', 'gemini', 'grok', 'cursor'];
const SHELL_BLOCKS = 7;

let run; let host; let M;
const q = (s) => JSON.stringify(s);
const key = async (k, code, vk, modifiers = 0) => {
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const tabs = (pid) => M.eval(`window.__idxTest.getState().terminals[${q(pid)}]?.map((t) => t.id) ?? []`);
const screenLines = (id) => M.eval(`window.__idxTerm?.inspect(${q(id)})?.lines ?? []`);
const hasLine = async (id, text) => (await screenLines(id)).some((l) => l.trim() === text);
const seesLine = (id, text, ms = 20000) => until(`terminal ${id} shows "${text}"`, () => hasLine(id, text), ms);
const blocks = () => M.eval(`[...document.querySelectorAll('[data-testid=code-block]')].map((b) => ({ lang: b.querySelector('[data-code-header] span')?.textContent ?? '', run: !!b.querySelector('[data-run-shell]'), more: !!b.querySelector('[data-run-paste]'), text: b.querySelector('pre, .code-html')?.textContent ?? '' }))`);
const blockButton = (i, sel) => M.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=code-block]')].filter((x) => x.querySelector('[data-run-shell]'))[${i}]; const el = b?.querySelector(${q(sel)}); if (!el) return false; el.click(); return true; })()`);
const confirmBox = () => M.eval(`(() => { const c = document.querySelector('[data-run-confirm]'); return c ? { text: c.querySelector('[data-run-confirm-text]')?.textContent ?? '', all: c.innerText, focus: document.activeElement?.getAttribute('data-run-confirm-cancel') !== null } : null; })()`);
const note = () => M.eval(`[...document.querySelectorAll('[data-run-note]')].map((n) => n.innerText.replace(/\\s+/g, ' ').trim())`);
const clickConfirm = (what) => M.eval(`document.querySelector(${q(`[data-run-confirm-${what}]`)})?.click()`);
const openChat = async (id) => { await M.eval(`document.querySelector('[data-chat-row="${id}"] button')?.click()`); await until(`chat ${id}`, () => M.eval(`document.body.innerText.includes('Three ways to check it')`), 15000); await sleep(400); };
const shot = async (name) => { if (!SHOTS) return; writeFileSync(join(OUT, name), Buffer.from((await M.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const themes = async (fn) => {
  for (const theme of ['light', 'dark']) {
    await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await M.eval(`document.documentElement.dataset.theme = ${q(theme)}`);
    await sleep(350);
    await fn(theme);
  }
};

try {
  // ---- seed: a project and one chat per CLI, each with the same answer ----
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const proj = await host.call('project.create', { path });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  KINDS.forEach((kind, i) => {
    const id = `chat-${kind}`;
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
      VALUES (?, ?, 'personal', ?, ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, kind, `Run check ${kind}`, now - 90_000 - i, now - 90_000 - i, now - 1000 - i);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`${id}-u`, id, 'user', JSON.stringify([{ type: 'text', text: 'How do I check it?' }]), now - 60_000);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`${id}-a`, id, 'assistant', JSON.stringify([{ type: 'text', text: ANSWER }]), now - 59_000);
  });
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await until('window ready', () => M.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS);
  await run.main.eval(`__idxWindows.setBounds(${q(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await openProject(M, proj.id);
  await sleep(800);
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await until('sidebar chats', async () => (await M.eval(`!!document.querySelector('[data-chat-row="chat-claude"]')`)) || (await M.eval(`[...document.querySelectorAll('button')].some((b) => /^Expand alpha$/.test(b.getAttribute('aria-label') ?? ''))`)), 15000);
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="chat-claude"]')`))) { await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Expand alpha$/.test(b.getAttribute('aria-label') ?? ''))?.click()`); await sleep(400); }

  // ---- 1. Run and Paste only on shell blocks, in the chats of every CLI ----
  for (const kind of KINDS) {
    await openChat(`chat-${kind}`);
    const b = await blocks();
    const shell = b.filter((x) => x.run);
    check(`${kind} chat: ${SHELL_BLOCKS} shell blocks have Run and Paste without running`, shell.length === SHELL_BLOCKS && shell.every((x) => x.more), { runs: shell.length, langs: b.map((x) => x.lang) });
    check(`${kind} chat: the ts block has no Run`, b.filter((x) => x.lang.startsWith('ts')).every((x) => !x.run), b.map((x) => [x.lang, x.run]));
  }
  await openChat('chat-claude');
  await M.eval(`window.__idxTest.getState().actions?.focusComposer?.()`).catch(() => null);

  // ---- 2. Run with no terminal: a Terminal tab opens in the project folder and the output appears ----
  check('no terminal tab before the first Run', (await tabs(proj.id)).length === 0);
  await blockButton(0, '[data-run-shell]');
  await until('a terminal tab opened', async () => (await tabs(proj.id)).length === 1, 15000);
  const t1 = (await tabs(proj.id))[0];
  await seesLine(t1, 'runblock-ok');
  check('Run opened a terminal in the project folder and the command ran (its output is on screen)', (await tabs(proj.id)).length === 1 && await hasLine(t1, 'runblock-ok'));
  const cwdOk = await M.eval(`window.__idxTest.getState().projects[${q(proj.id)}].path`);
  check('the terminal belongs to the project (its folder)', cwdOk === path, cwdOk);
  await until('note shown', async () => (await note()).some((n) => /^Sent to Terminal 1\b/.test(n)), 8000).catch(() => null);
  check('the block says "Sent to Terminal 1" with a Show link', (await note()).some((n) => /^Sent to Terminal 1 Show$/.test(n)), await note());

  // ---- 3. Paste without running leaves the text at the prompt; Run runs a multi-line block as one ----
  // ticket 639: Paste without running is a button on the block (the one-row ⌄ menu is gone).
  await blockButton(1, '[data-run-paste]');
  await until('pasted', async () => (await screenLines(t1)).some((l) => l.includes('echo multi-two')), 8000);
  check('Paste without running: the two lines wait at the prompt and nothing ran', await hold('paste does not run', async () => !(await hasLine(t1, 'multi-one')) && !(await hasLine(t1, 'multi-two')), 700), await screenLines(t1));
  check('the note says Pasted', (await note()).some((n) => /^Pasted in Terminal 1\b/.test(n)), await note());
  await host.call('terminal.write', { terminalId: t1, data: '\x03' }); // clear the prompt line (Ctrl-C)
  await sleep(500);
  await blockButton(1, '[data-run-shell]');
  await seesLine(t1, 'multi-one');
  await seesLine(t1, 'multi-two');
  check('Run on a multi-line block runs it as one pasted block (both lines ran)', (await hasLine(t1, 'multi-one')) && (await hasLine(t1, 'multi-two')));

  // ---- 4. a $ prompt is stripped, the output line of the block is not sent ----
  await blockButton(4, '[data-run-shell]');
  await seesLine(t1, 'prompt-stripped');
  check('a console block sends only the $ line (prompt removed)', (await screenLines(t1)).filter((l) => l.trim() === 'prompt-stripped').length === 1, await screenLines(t1));

  // ---- 5. a risky block asks first and shows the exact text; Cancel and Esc send nothing ----
  await blockButton(2, '[data-run-shell]');
  await until('confirm shown', async () => (await confirmBox()) !== null, 5000);
  let c = await confirmBox();
  check('sudo asks first and shows the exact text', c?.text === 'sudo echo never-confirmed' && /administrator/i.test(c.all), c);
  check('Cancel has the focus (Return does not run it)', c?.focus === true, c);
  check('nothing was sent while it asked', await hold('confirm sends nothing', async () => !(await hasLine(t1, 'never-confirmed')), 600));
  if (SHOTS) {
    await themes(async (theme) => {
      await M.eval(`document.querySelector('[data-run-confirm]')?.scrollIntoView({ block: 'center' })`);
      await sleep(200);
      await shot(`runshell-confirm-${theme}-1440.png`);
    });
  }
  await clickConfirm('cancel');
  check('Cancel closes it and sends nothing', (await confirmBox()) === null && !(await hasLine(t1, 'never-confirmed')));
  await blockButton(2, '[data-run-shell]');
  await until('confirm again', async () => (await confirmBox()) !== null, 5000);
  await key('Escape', 'Escape', 27);
  await until('confirm closed', async () => (await confirmBox()) === null ? true : null, 4000);
  check('Esc closes it and sends nothing', (await confirmBox()) === null && await hold('esc sends nothing', async () => !(await hasLine(t1, 'never-confirmed')), 300));

  // ---- 6. a long block asks once; the next long one runs at once ----
  await blockButton(3, '[data-run-shell]');
  await until('long confirm', async () => (await confirmBox()) !== null, 5000);
  c = await confirmBox();
  check('an 11-line block asks and shows all its text', /longa-1\b/.test(c?.text ?? '') && /longa-11\b/.test(c?.text ?? '') && /long/i.test(c?.all ?? ''), c);
  await clickConfirm('run');
  await seesLine(t1, 'longa-11');
  check('Run anyway ran the whole block', (await hasLine(t1, 'longa-1')) && (await hasLine(t1, 'longa-11')));
  await blockButton(6, '[data-run-shell]');
  check('the same kind is not asked again this session', await hold('long block is not asked again', async () => (await confirmBox()) === null, 500), await confirmBox());
  await seesLine(t1, 'longb-11');
  check('the second long block ran at once', await hasLine(t1, 'longb-11'));

  // ---- 7. a shell that is busy is never typed into ----
  await blockButton(5, '[data-run-shell]'); // sleep 25
  await until('sleep started', async () => (await host.call('terminal.foreground', { terminalId: t1 }))?.command !== null, 8000);
  await blockButton(0, '[data-run-shell]'); // echo runblock-ok again
  await until('second tab', async () => (await tabs(proj.id)).length === 2, 15000);
  const t2 = (await tabs(proj.id))[1];
  await seesLine(t2, 'runblock-ok');
  check('Terminal 1 was busy (sleep): the command went to a new Terminal 2 and ran there', (await tabs(proj.id)).length === 2 && await hasLine(t2, 'runblock-ok'));
  check('Terminal 1 got nothing while busy', (await screenLines(t1)).filter((l) => l.trim() === 'runblock-ok').length <= 1, await screenLines(t1));
  await until('note names Terminal 2', async () => (await note()).some((n) => /^Sent to Terminal 2\b/.test(n)), 6000).catch(() => null);
  check('the note names Terminal 2', (await note()).some((n) => /^Sent to Terminal 2 Show$/.test(n)), await note());
  await host.call('terminal.write', { terminalId: t1, data: '\x03' });
  await until('sleep stopped', async () => (await host.call('terminal.foreground', { terminalId: t1 }))?.command === null, 8000);

  // ---- 8. Show focuses the tab the text went to ----
  await M.eval(`window.__idxTest.setState({ terminalSelect: null })`);
  await M.eval(`document.querySelector('[data-testid=code-block] [data-run-show]')?.click()`);
  await sleep(500);
  const shown = await M.eval(`document.querySelector('aside[aria-label=Panel] [role=tab][aria-selected=true][data-tab-id]')?.getAttribute('data-tab-id') ?? null`);
  check('Show brings that terminal tab to the front', shown === t2 || shown === t1, { shown, t1, t2 });

  // ---- 9. ⌥⌘R runs the last shell block ----
  await M.eval(`document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]')?.focus()`);
  const before = (await screenLines(t2)).filter((l) => l.trim() === 'longb-11').length;
  await key('r', 'KeyR', 82, 4 | 1); // ⌘ + ⌥
  await until('shortcut ran the last block', async () => (await screenLines(t2)).filter((l) => l.trim() === 'longb-11').length > before || (await screenLines(t1)).some((l) => l.trim() === 'longb-11'), 12000);
  check('⌥⌘R ran the last shell block (the long kind was confirmed already)', (await screenLines(t2)).filter((l) => l.trim() === 'longb-11').length > before || (await screenLines(t1)).some((l) => l.trim() === 'longb-11'));

  // ---- 10. screenshots of a block with Run ----
  if (SHOTS) {
    await M.eval(`document.querySelectorAll('[data-testid=code-block]')[0]?.scrollIntoView({ block: 'center' })`);
    await themes(async (theme) => { await shot(`runshell-block-${theme}-1440.png`); });
  }

  // ---- 11. Settings: switch Run off, then Reset ----
  await M.eval(`window.__idxTest.actions.openSettings('permissions')`);
  await until('run setting', async () => M.eval(`!!document.querySelector('[data-run-shell] [data-setting-key=runShellEnabled]')`), 8000);
  check('Shell commands is one group, with ! and Run inside it', await M.eval(`(() => { const sec = [...document.querySelectorAll('[data-settings-section]')].find((s) => (s.getAttribute('data-settings-section') || '') === 'Shell commands'); const t = sec?.innerText ?? ''; return t.includes('Run commands with !') && t.includes('Run and Paste on shell blocks'); })()`));
  // IDX-638: the setting is one switch (role=switch) in its row, on by default; one click turns it off.
  check('Run setting: one switch, on by default', await M.eval(`(() => { const sw = [...document.querySelectorAll('[role=switch]')].find((t) => t.closest('[data-row-layout]')?.innerText.includes('Run and Paste on shell blocks')); return !!sw && sw.checked; })()`));
  await M.eval(`[...document.querySelectorAll('[role=switch]')].find((t) => t.closest('[data-row-layout]')?.innerText.includes('Run and Paste on shell blocks'))?.click()`);
  await sleep(300);
  await M.eval(`window.__idxTest.setState({ view: 'chat' })`);
  await sleep(500);
  await openChat('chat-claude');
  check('Run switched off in Settings: no Run on any block', (await blocks()).every((x) => !x.run));
  await M.eval(`window.__idxTest.actions.openSettings('permissions')`);
  await until('reset button', () => M.eval(`!!document.querySelector('[data-setting-key=runShellEnabled] [data-testid=setting-reset]')`), 8000);
  await M.eval(`document.querySelector('[data-setting-key=runShellEnabled] [data-testid=setting-reset]')?.click()`);
  await sleep(300);
  await M.eval(`window.__idxTest.setState({ view: 'chat' })`);
  await sleep(500);
  await openChat('chat-claude');
  check('Reset to default brings Run back', (await blocks()).filter((x) => x.run).length === SHELL_BLOCKS);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  try { host?.close(); } catch { /* closed */ }
  if (run) await run.close();
  await settled(run);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'run-shell.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

