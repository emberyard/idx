#!/usr/bin/env node
// Terminal attention check (IDX-416): live, hidden scratch IDX Dev; the terminal runs scripts/live/fake-claude-hooks.mjs, which posts the
// CLI's own hook events (the --settings HTTP hooks IDX passes) when this script appends them to its control file. CDP/RPC only.
//
//   pnpm build && scripts/live/live-lock.sh termattn pnpm live:termattn [outDir]
//
// Two terminal chats (A, B) in project alpha, one in beta (C). B is in front and "focused" (the window focus is faked, hidden windows have none).
// Events arrive on A (not in front) and on B (in front), as a terminal-mode chat sees them. Per step the check reads every surface:
//   host status + attention · sidebar row glyph · Needs you rail · project tab glyph · window title · dock badge/bounce · OS notifications ·
//   the in-terminal chip. Expected (the spec in docs/DEVELOPING.md "Attention path"):
//   1. turn finished (Stop) on a chat NOT in front: row shows Finished (unread); IDX-636: no notification, no badge, no tab mark, no title count.
//   2. permission prompt (PermissionRequest and/or Notification permission_prompt): needs_you after the settle, rail + tab + title + badge,
//      one notification (a repeat does not notify again), and the tool finishing (PostToolUse) clears it.
//   3. question (elicitation_dialog) and error (StopFailure): same surfaces, own labels.
//   4. a long tool (PreToolUse, no more events) stays Working; idle_prompt never needs you.
//   5. the chat IN FRONT of a FOCUSED window: no notification, no bounce, no unread (he is looking); unfocused: notified.
//   6. setting off (Settings: Notify when a chat needs me): no notification, the rail and glyphs still show.
//   7. the keystroke rules: a focus report / terminal reply is not typing; real typing after a prompt means Claude is working again.
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-termattn-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termattn-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
const CTL = join(DIR, 'ctl');
for (const d of [BIN, CTL, join(DIR, 'home')]) mkdirSync(d, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-hooks.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_LIVE_PROJECT_TABS: '1', IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_HOOK_CTL: CTL, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` }; // IDX-955: project tabs are off by default (#737); this check drives the top strip
const SETTLE = 1500; // CLAUDE_HOOKS.promptSettleMs

let run; let host; let M; let win;
const fire = (tid, body) => appendFileSync(join(CTL, `${tid}.cmd`), typeof body === 'string' ? `${body}\n` : `${JSON.stringify(body)}\n`);
const hostSession = async (id) => (await host.call('session.list', { includeArchived: true })).find((s) => s.id === id);
const attention = () => host.call('attention.list', {});
const notes = () => run.main.eval('JSON.stringify(globalThis.__idxNotifications ?? [])').then(JSON.parse);
const dock = () => run.main.eval('JSON.stringify(globalThis.__idxDock ?? { badge: [], bounce: [] })').then(JSON.parse);
// IDX-1433: the v5 sidebar (IDX-1259) draws no glyph per row and has no Needs you group. A chat row carries ONE mark (sidebar/marks.tsx RowMark: needs | failed | running) and an
// unread finished chat says "Done" in its row description; a folded project row rolls up needs > failed > running. This reads those back into the old words the checks use:
// running -> 'running', needs -> 'approval', failed -> 'error', unread finished -> 'done'. `rail` is how many chat rows show a needs or failed mark (the list that stays on screen).
const surfaces = (chatId, projectId) => M.eval(`(() => {
  const word = { running: 'running', needs: 'approval', failed: 'error' };
  const rowEl = document.querySelector('[data-chat-row="${chatId}"]');
  const marks = (el) => [...(el ? el.querySelectorAll('[data-row-mark-kind]') : [])].map((x) => word[x.getAttribute('data-row-mark-kind')] ?? x.getAttribute('data-row-mark-kind'));
  const row = marks(rowEl);
  if (/(^| · )Done( · |$)/.test(rowEl?.querySelector(':scope > button')?.getAttribute('aria-description') ?? '')) row.push('done');
  return {
    row,
    inbox: document.querySelector('[data-testid=needs-you-count]')?.getAttribute('data-count') ?? null,
    rail: [...document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row] [data-row-mark-kind=needs], nav[aria-label=Sidebar] [data-chat-row] [data-row-mark-kind=failed]')].length,
    // The project's own row (folded: its roll-up mark; open: none, its chats carry their own).
    tab: marks(document.querySelector('[data-project-row="${projectId}"]')?.firstElementChild),
    tabRow: !!document.querySelector('[data-project-row="${projectId}"]'),
    stripInHeader: !!document.querySelector('header [data-strip-tab]'),
    title: document.title,
    chip: !!document.querySelector('[data-testid=terminal-waiting-chip]'),
  };
})()`);
const open = async (id) => {
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`), 10000);
  await M.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`);
  await sleep(900);
};
const claudeChats = async () => (await host.call('session.list', { includeArchived: true })).filter((s) => s.kind === 'claude');

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  win = first.id;
  M = await rendererFor(PORTS, win);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await skipIntro(M);
  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); return host.call('project.create', { path }); };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  await run.main.eval(`__idxWindows.adopt(${JSON.stringify(win)}, ${JSON.stringify(beta.id)})`);
  await run.main.eval(`__idxWindows.adopt(${JSON.stringify(win)}, ${JSON.stringify(alpha.id)})`);
  // IDX-1433: no "Expand alpha" label on the v5 project row; open the project's fold through the store action the row uses.
  await until('alpha in sidebar', () => M.eval(`!!document.querySelector('[data-project-row="${alpha.id}"]')`), 10000);
  await M.eval(`window.__idxTest.actions.toggleExpanded(${JSON.stringify(alpha.id)}, true)`);
  await sleep(500);
  // File ▸ New Chat in Terminal opens the Start card. Start is the press that creates the Claude terminal chat.
  const newTerminalChat = async (name) => {
    const opened = await run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const walk = (items) => { for (const i of items) { if (i.label === 'New Chat in Terminal') return i; if (i.submenu) { const r = walk(i.submenu.items); if (r) return r; } } }; const it = walk(Menu.getApplicationMenu().items); if (!it) return false; it.click(); return it.accelerator; })()`);
    check(`File ▸ New Chat in Terminal (⌥⌘T) opens the Start card for ${name}`, opened === 'Alt+Cmd+T' || opened === 'Cmd+Alt+T');
    const started = await until(`${name} start card`, () => M.eval(`(() => { const b = document.querySelector('[data-testid=terminal-draft-start]'); if (!b) return null; b.click(); return true; })()`), 8000).catch(() => false);
    check(`Start creates the Claude terminal for ${name}`, !!started);
    await until(`terminal ${name}`, () => M.eval(`!!document.querySelector('[data-testid=chat-terminal]')`), 15000);
  };
  await newTerminalChat('A');
  await newTerminalChat('B');
  const chats = await claudeChats();
  const [A, B] = chats.sort((x, y) => x.createdAt - y.createdAt);
  const tidOf = async (s) => (await until('terminal id', async () => (await hostSession(s.id))?.handoff?.terminalId, 15000));
  const tA = await tidOf(A); const tB = await tidOf(B);
  await until('fakes started', () => { try { return readFileSync(join(CTL, `${tA}.log`), 'utf8').includes('post SessionStart') && readFileSync(join(CTL, `${tB}.log`), 'utf8').includes('post SessionStart'); } catch { return false; } }, 20000);
  log('A', A.id.slice(0, 8), 'B', B.id.slice(0, 8), 'alpha', alpha.id.slice(0, 8));
  await run.main.eval(`__idxWindows.focusAs(${JSON.stringify(win)})`); // the window is focused (faked)
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // and its page thinks so too (document.hasFocus)
  await open(B.id); // B in front
  const n0 = (await notes()).length;
  const d0 = await dock();
  const S = (s) => surfaces(s.id, alpha.id);
  const status = async (s) => (await hostSession(s.id)).status;

  // 1. turn finished on A (B in front, window focused)
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  await until('A working', async () => (await status(A)) === 'working', 8000);
  let s = await S(A);
  // IDX-617 list glyphs: a still ring ('running') for working, an ink dot ('unread') for a new reply.
  check('1 working: the row shows Working', s.row.includes('running'), s);
  fire(tA, { hook_event_name: 'Stop' });
  await until('A done', async () => (await status(A)) === 'done', 8000);
  await until('unread row', async () => (await S(A)).row.includes('done') ? true : null, 4000).catch(() => {});
  s = await S(A);
  const a1 = await attention();
  check('1 finished: host status done + a done attention item', a1.some((a) => a.sessionId === A.id && a.kind === 'done'), a1);
  check('1 finished: the row shows Finished (the new-reply mark)', s.row.includes('done'), s);
  // IDX-636: a finished reply is quiet everywhere but its own row: no notification (opt-in only), no badge, no count in the title.
  // IDX-652 / IDX-1433: a finished chat rolls up nothing onto its project row any more (v5: only needs you, failed and working roll up); never a Finished / needs-you mark for it.
  check('1 finished: the project row carries no roll-up mark, and the header has no project tab', !s.stripInHeader && (!s.tabRow || s.tab.length === 0), s);
  let nn = await notes();
  // IDX-1433: "Notify when a chat finishes" is ON by default now (config-default-on.ts, config-control.ts notifyFinished default true): a reply finishing in a chat you are not looking at
  // gives ONE silent notification (no sound), and still no bounce, badge or title count (checked next).
  check('1 finished: one silent notification by default (Notify when a chat finishes is on), nothing louder', nn.length - n0 === 1 && nn[n0]?.silent === true && /Finished/.test(nn[n0]?.body ?? ''), nn.slice(n0));
  const dk = await dock();
  check('1 finished: no dock badge, no bounce', (dk.badge.at(-1) ?? '') === '' && dk.bounce.length === d0.bounce.length, dk);
  check('1 finished: window title carries no count', !/^\(\d+\)/.test(s.title), s.title);
  await open(A.id);
  await until('unread cleared', async () => (await S(A)).row.includes('done') ? null : true, 4000).catch(() => {});
  s = await S(A);
  check('1 opening the chat clears the unread (row no longer Finished)', !s.row.includes('done'), s);
  check('1 the badge stays empty', ((await dock()).badge.at(-1) ?? '') === '', (await dock()).badge);
  await open(B.id);

  // 2. permission prompt on A
  const n1 = (await notes()).length;
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  fire(tA, { hook_event_name: 'PreToolUse', tool_name: 'Bash' });
  await sleep(300);
  fire(tA, { hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
  if (process.env.TERMATTN_LEGACY) fire(tA, { hook_event_name: 'Notification', notification_type: 'permission_prompt' }); // baseline runs on code that ignores PermissionRequest
  check('2 prompt: not needs_you before the settle', await hold('still working before settle', async () => (await status(A)) === 'working', 300), await status(A));
  await until('A needs_you', async () => (await status(A)) === 'needs_you', 8000);
  await until('approval row', async () => (await S(A)).row.includes('approval') ? true : null, 4000).catch(() => {});
  s = await S(A);
  check('2 prompt: PermissionRequest alone makes the chat need you (permission)', (await attention()).some((a) => a.sessionId === A.id && a.kind === 'permission'), await attention());
  check('2 prompt: row shows the diamond', s.row.includes('approval'), s);
  check('2 prompt: Needs you rail lists it', s.rail === 1, s);
  check('2 prompt: the rail does not call a terminal chat Stopped', !(await M.eval(`(document.querySelector('[data-sidebar-section=needs-you]') ?? document.querySelector('[data-chat-row="${A.id}"]'))?.innerText ?? ''`)).includes('Stopped'));
  // The sidebar is open, so the Needs you group is the list (the header count is only while the sidebar is hidden). The window title carries the count. The project row does not, and the header has no project tab (IDX-1183, IDX-1259).
  check('2 prompt: the window title counts the one chat waiting, and the project row / header do not repeat it', s.rail === 1 && !s.tab.includes('needs-you-count') && !s.stripInHeader && /^\(1\)/.test(s.title), s);
  nn = await notes();
  check('2 prompt: one notification (not swallowed by the earlier Finished one)', nn.length - n1 === 1, nn.slice(n1));
  check('2 prompt: one Dock bounce', (await dock()).bounce.length - d0.bounce.length === 1, (await dock()).bounce);
  fire(tA, { hook_event_name: 'Notification', notification_type: 'permission_prompt' });
  check('2 prompt: the repeat Notification does not notify again', await hold('one note only', async () => (await notes()).length - n1 === 1, SETTLE + 800), (await notes()).slice(n1));
  fire(tA, { hook_event_name: 'PostToolUse', tool_name: 'Bash' });
  await until('A working again', async () => (await status(A)) === 'working', 8000);
  await sleep(800);
  s = await S(A);
  check('2 prompt answered (PostToolUse): rail empty, row Working', s.rail === 0 && s.row.includes('running'), s);

  // 4. a long tool: nothing more arrives, it stays working; idle_prompt never needs you
  fire(tA, { hook_event_name: 'PreToolUse', tool_name: 'Bash' });
  check('4 long tool: still Working', await hold('long tool stays working', async () => (await status(A)) === 'working', SETTLE + 1500), await status(A));
  fire(tA, { hook_event_name: 'Notification', notification_type: 'idle_prompt' });
  check('4 idle_prompt does not need you', await hold('idle prompt stays working', async () => (await status(A)) === 'working', SETTLE + 800), await status(A));

  // 3. question, then error
  fire(tA, { hook_event_name: 'Notification', notification_type: 'elicitation_dialog' });
  await until('A question', async () => (await attention()).some((a) => a.sessionId === A.id && a.kind === 'question'), 8000);
  check('3 question: needs you (question)', (await attention()).some((a) => a.sessionId === A.id && a.kind === 'question'));
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  await until('A working 3', async () => (await status(A)) === 'working', 8000);
  fire(tA, { hook_event_name: 'StopFailure', message: 'API error' });
  await until('A error', async () => (await status(A)) === 'error', 8000);
  await sleep(800);
  s = await S(A);
  check('3 error: row shows the cross and the rail lists it', s.row.includes('error') && s.rail === 1, s);
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  await until('A working 3b', async () => (await status(A)) === 'working', 8000);
  fire(tA, { hook_event_name: 'Stop' });
  await until('A done 3b', async () => (await status(A)) === 'done', 8000);
  await open(A.id);
  await until('terminal in front', () => M.eval(`!!document.querySelector('[data-testid=chat-terminal]')`), 8000).catch(() => null);

  // 5. the chat in front of a focused window: no notification; then unfocused: notified (IDX-636: finished banners are opt-in, so on here)
  await host.call('settings.set', { notifyFinished: true });
  await open(B.id);
  await sleep(800);
  const n5 = (await notes()).length;
  const b5 = (await dock()).bounce.length;
  fire(tB, { hook_event_name: 'UserPromptSubmit' });
  await until('B working 5', async () => (await status(B)) === 'working', 8000);
  fire(tB, { hook_event_name: 'Stop' });
  await until('B done 5', async () => (await status(B)) === 'done', 8000);
  await hold('focused finish stays quiet', async () => (await notes()).length === n5 && (await dock()).bounce.length === b5, 1800);
  s = await S(B);
  check('5 looking at B: no notification', (await notes()).length === n5, (await notes()).slice(n5));
  check('5 looking at B: no bounce', (await dock()).bounce.length === b5);
  check('5 looking at B: no unread left behind', !s.row.includes('done') && !s.row.includes('unread'), s);
  await run.main.eval(`__idxWindows.focusAs(null)`); // the window loses focus
  fire(tB, { hook_event_name: 'UserPromptSubmit' });
  await until('B working 5b', async () => (await status(B)) === 'working', 8000);
  fire(tB, { hook_event_name: 'Stop' });
  await until('B done 5b', async () => (await status(B)) === 'done', 8000);
  await until('unfocused finished note', async () => (await notes()).length - n5 === 1, 8000);
  check('5 window unfocused: notified even for the chat in front', (await notes()).length - n5 === 1, (await notes()).slice(n5));
  await run.main.eval(`__idxWindows.focusAs(${JSON.stringify(win)})`);
  await host.call('settings.set', { notifyFinished: false });

  // 7. keystroke rules (through the host, as the terminal view writes them)
  await open(A.id);
  const write = (tid, data) => host.call('terminal.write', { terminalId: tid, data });
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  await until('A working 7', async () => (await status(A)) === 'working', 8000);
  fire(tA, { hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
  await until('A needs_you 7', async () => (await status(A)) === 'needs_you', 8000);
  await write(tA, '\x1b[O'); await write(tA, '\x1b[I'); await write(tA, '\x1b[12;40R'); // focus reports and a cursor reply: not typing
  check('7 a focus report / terminal reply does not answer the prompt', await hold('focus report leaves the prompt', async () => (await status(A)) === 'needs_you', 800), await status(A));
  await write(tA, 'y');
  await until('A working after answer', async () => (await status(A)) === 'working', 5000).catch(() => null);
  check('7 typing the answer: the chat is Working again (not Idle) while the tool runs', (await status(A)) === 'working', await status(A));
  await write(tA, '\x1b'); // Esc: Claude Code interrupts and sends no Stop
  await until('A idle after Esc', async () => (await status(A)) === 'idle', 8000).catch(() => null);
  check('7 Esc with no hook after it: the turn is over (Idle), not Working forever', (await status(A)) === 'idle', await status(A));

  // 8. in the terminal in front: a chip when scrolled up, an edge flash when it starts waiting
  for (let i = 0; i < 160; i++) fire(tA, 'print line ' + i);
  await until('lines painted', () => M.eval(`(document.querySelector('[data-testid=chat-terminal]')?.innerText ?? '').includes('print line 159')`), 8000).catch(() => null);
  const box = await M.eval(`(() => { const r = document.querySelector('[data-testid=chat-terminal]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: -3000 });
  await sleep(600);
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  await until('A working 8', async () => (await status(A)) === 'working', 8000);
  fire(tA, { hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
  await until('A needs_you 8', async () => (await status(A)) === 'needs_you', 8000);
  await sleep(300);
  const flash = await M.eval(`document.querySelector('[data-testid=chat-terminal]')?.getAttribute('data-attn-flash')`);
  check('8 the terminal edge flashes when its chat starts waiting', flash === 'waiting', flash);
  s = await S(A);
  check('8 scrolled up: the "Claude is waiting for you" chip shows', s.chip === true, s);
  mkdirSync(join(OUT, 'shots'), { recursive: true });
  const shot = async (name) => { const r = await M.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'shots', name), Buffer.from(r.data, 'base64')); };
  await shot('waiting-scrolled-up.png');
  await M.eval(`document.querySelector('[data-testid=terminal-waiting-chip]')?.click()`);
  await sleep(600);
  s = await S(A);
  check('8 the chip jumps to the latest output and goes', s.chip === false, s);
  fire(tA, { hook_event_name: 'PostToolUse' });
  await until('A working 8b', async () => (await status(A)) === 'working', 8000);
  fire(tA, { hook_event_name: 'Stop' });
  await until('A done after the scrolled stop', async () => (await status(A)) === 'done', 8000).catch(() => null);

  // 9. screenshots (IDX_LIVE_SHOTS=1): A waiting + scrolled up in front, B finished unread; 5120x2880 and 1280x800, light and dark
  if (process.env.IDX_LIVE_SHOTS === '1') {
    fire(tB, { hook_event_name: 'UserPromptSubmit' });
    await until('B working 9', async () => (await status(B)) === 'working', 8000);
    fire(tB, { hook_event_name: 'Stop' });
    await until('B done 9', async () => (await status(B)) === 'done', 8000);
    await open(A.id);
    fire(tA, { hook_event_name: 'UserPromptSubmit' });
    await until('A working 9', async () => (await status(A)) === 'working', 8000);
    for (let i = 0; i < 80; i++) fire(tA, 'print line ' + i);
    await sleep(800);
    const box9 = await M.eval(`(() => { const r = document.querySelector('[data-testid=chat-terminal]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box9.x, y: box9.y, deltaX: 0, deltaY: -3000 });
    fire(tA, { hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
    await until('A needs_you 9', async () => (await status(A)) === 'needs_you', 8000);
    await hold('approval stays for the resting shot', async () => (await status(A)) === 'needs_you', 2500);
    mkdirSync(join(OUT, 'shots'), { recursive: true });
    for (const [w, h] of [[5120, 2880], [1280, 800]]) {
      for (const scheme of ['light', 'dark']) {
        await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await sleep(400);
        const r = await M.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, 'shots', `attention-${w}-${scheme}.png`), Buffer.from(r.data, 'base64'));
      }
    }
    await M.send('Emulation.clearDeviceMetricsOverride');
    await M.send('Emulation.setEmulatedMedia', { features: [] });
    log('screenshots in', join(OUT, 'shots'));
  }

  // 6. the setting off
  await host.call('settings.set', { notifyAttention: false }).catch((e) => log('settings.set', String(e).slice(0, 120)));
  await open(B.id);
  const n6 = (await notes()).length;
  fire(tB, { hook_event_name: 'UserPromptSubmit' });
  await sleep(500);
  await open(A.id);
  fire(tB, { hook_event_name: 'PermissionRequest', tool_name: 'Bash' });
  await until('B needs_you', async () => (await status(B)) === 'needs_you', 8000);
  await hold('setting off stays quiet', async () => (await notes()).length === n6, 1000);
  s = await S(B);
  check('6 setting off: no notification', (await notes()).length === n6, (await notes()).slice(n6));
  check('6 setting off: the rail still shows it', s.rail >= 1, s);

  if (process.env.IDX_LIVE_SHOTS === '1') {
    await clickButton(M, '^Settings$');
    await sleep(400);
    const sr = await M.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(OUT, 'shots', 'settings-notify.png'), Buffer.from(sr.data, 'base64'));
  }
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(list, null, 2));
} finally {
  try { host?.close(); } catch { /* gone */ }
  await run?.close().catch(() => {});
  killLeftovers(DIR); // IDX-569: a hard-stopped host leaves its terminal CLIs; the orphan check (IDX-435) fails the run on them
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length ? 1 : 0);
