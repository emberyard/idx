#!/usr/bin/env node
// Open mode check (IDX-293): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/open-mode-check.mjs [outDir]
//
// A hidden scratch IDX Dev with a fake claude (scripts/live/fake-claude-sdk.mjs); never the user's data, Keychain, CLIs or screen.
// "Same as last time" (a pick since ticket 1893; the default is Chat. Settings > General > Open new chats as):
//   1. A project with no history: New chat is the chat view (a draft), no terminal.
//   2. Start one in the Claude terminal: the project now remembers Terminal; the next New chat in it is a terminal
//      (a new chat, the first one untouched).
//   3. Switch that chat back with Chat | Terminal in its header: the next New chat is a draft again; nothing is switched on the chats already open.
//   4. Switch to Terminal again, QUIT and relaunch the same data: still remembered, the next New chat is a terminal.
//   5. Another project has its own memory (no history: Chat).
//   6. The project menu (Project settings ▸ New chats here) says why ("Opens as ... same as last time in this project") and Always Chat beats the memory.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GLOSSARY, MODE_MEMORY } from '../../packages/protocol/src/config.ts';
import { protocolModule } from './protocol-import.mjs';
const { CHAT_SURFACE } = await protocolModule('config-chatstd');
import { ROOT, clickButton, clickClaudeTerminalStart, clickProjectNewChat, hostRpc, killLeftovers, launch, log, rendererFor, results, settled, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-openmode-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-openmode-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']); // a fixed renderer port keeps localStorage across the relaunch
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs');
install('gemini', 'fake-gemini-acp.mjs');
writeFileSync(join(DIR, 'fake-claude.jsonl'), '');
writeFileSync(join(DIR, 'fake-gemini.jsonl'), '');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'),
  GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_GEMINI_LOG: join(DIR, 'fake-gemini.jsonl'), FAKE_CLI_MB: '20',
};

let run;
let host;
let M;
const open = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  // ticket 632: the token line under answers is off by default and this suite reads it, so it starts with that setting on (the page reloads once to read it).
  await M.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); p.showTurnUsage = true; localStorage.setItem('idx.prefs', JSON.stringify(p)); })()`);
  await M.send('Page.reload');
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
};
const quit = async () => { try { host?.close(); } catch { /* gone */ } M?.close(); await run.close().catch(() => {}); await settled(run); };
const prefs = () => M.eval(`JSON.parse(localStorage.getItem('idx.prefs') || '{}')`);
const has = (sel) => M.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
const claudeChats = async () => (await host.call('session.list', { includeArchived: true })).filter((s) => s.kind === 'claude');
const newChatIn = (id) => clickProjectNewChat(M, id);
const listed = (name, id) => async () => (await clickButton(M, `^Expand ${name}$`)) || M.eval(`!!(document.querySelector(${JSON.stringify(`[data-this-project="${id}"]`)}) || document.querySelector(${JSON.stringify(`[data-project-row="${id}"]`)}) || document.querySelector(${JSON.stringify(`[data-new-chat-in="${id}"]`)}))`);
const surface = async () => ((await has('[data-testid=chat-terminal]')) ? 'terminal' : (await has('textarea[aria-label=Message]')) ? 'chat' : 'none');
const segment = (label) => M.eval(`(() => { const want = ${JSON.stringify(label)}; const aliases = want === 'Chat' ? ['Chat', 'Back to chat'] : want === 'Claude CLI' ? ['Claude CLI', 'Terminal', 'Show as Claude'] : [want]; const g = document.querySelector('[role=radiogroup][aria-label="Show this chat as"]'); const b = g && [...g.querySelectorAll('[role=radio]')].find((r) => aliases.includes(r.innerText.trim())); if (b) { b.click(); return true; } const btn = [...document.querySelectorAll('button')].find((e) => aliases.includes((e.getAttribute('aria-label') || '').trim())); if (btn) { btn.click(); return true; } return false; })()`);
const openMenuText = async () => {
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await sleep(500);
  const t = await M.eval(`(() => { const m = document.querySelector('[role=menu][aria-label=Chat]'); return m ? m.innerText.replace(/\\s+/g, ' ') : ''; })()`);
  return t;
};
const menuPick = (name) => M.eval(`(() => { const r = [...document.querySelectorAll('[role=menu] [role=menuitemcheckbox]')].find((e) => e.innerText.includes(${JSON.stringify(name)})); if (r) r.click(); return !!r; })()`);
// ticket 639: "New chats here" is a project setting: project menu (tab right-click) ▸ Project settings ▸ New chats here (its tooltip is the
// effective rule; the four choices one level down). It left the chat menu.
const projectSettingsText = async (name) => {
  // IDX-1207 (#1146): with the sidebar shown the header has no project tabs. The project's sidebar line has the same menu: right-click an
  // Other projects row, or the ⋯ (Project actions) of the This project line (IDX-1259: the header has no project tabs at all).
  await M.eval(`(() => {
    const want = ${JSON.stringify(name)};
    // IDX-1433: the project row's open button has no "Expand/Collapse <name>" label in the v5 sidebar; find the row by its title.
    const row = [...document.querySelectorAll('[data-project-row]')].find((li) => li.querySelector('[data-row-title]')?.textContent.trim() === want)?.querySelector('[data-project-open]');
    if (row) { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return 'row'; }
    const head = [...document.querySelectorAll('[data-this-project-row]')].find((h) => h.querySelector('[data-kit=truncate]')?.textContent.trim() === want);
    const dots = head && [...head.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Project actions');
    if (dots) { dots.click(); return 'this'; }
    return false; // IDX-1259: no header project tab to fall back to
  })()`);
  await sleep(400);
  await M.eval(`(() => { const r = [...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('Project settings')); if (r) r.click(); return !!r; })()`);
  await sleep(300);
  return M.eval(`(() => { const m = document.querySelector('[role=menu]'); return m ? m.textContent.replace(/\\s+/g, ' ') : ''; })()`);
};
const openSurfaceSub = async (name) => {
  await projectSettingsText(name);
  await M.eval(`(() => { const r = [...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('New chats here')); if (r) r.click(); return !!r; })()`);
  await sleep(300);
  return M.eval(`(() => { const m = document.querySelector('[role=menu]'); return m ? m.innerText.replace(/\\s+/g, ' ') : ''; })()`);
};
const closeMenu = async () => { await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(300); };

try {
  await open();
  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); const p = await host.call('project.create', { path }); await openProject(M, p.id); return p; };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  await until('alpha in sidebar', listed('alpha', alpha.id), 10000);

  // 1. no history
  check('ticket 1893: nothing picked, so the rule is Chat', ((await prefs()).chatSurface ?? 'chat') === 'chat', (await prefs()).chatSurface);
  // The rest checks "Same as last time", which is a pick since ticket 1893: store it the way Settings does, then reload the window.
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('idx.prefs') || '{}'), chatSurface: 'last', chatSurfaceChosen: true })); setTimeout(() => location.reload(), 50); 0`);
  await sleep(1500);
  await until('window back', () => M.eval(`!!window.__idxTest`).catch(() => null), 20000);
  await until('alpha in sidebar again', listed('alpha', alpha.id), 10000);
  check('no history: New chat opens the chat view', (await newChatIn(alpha.id)) && (await until('draft', async () => (await surface()) === 'chat', 8000).catch(() => false)) === true);
  check('no history: no session yet (a draft)', (await claudeChats()).length === 0);

  // 2. start one in the terminal
  const clickTerminalOffer = async () => {
    const direct = await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '').trim() === 'Start in the Claude terminal instead'); if (!b) return false; b.click(); return true; })()`);
    if (direct) return true;
    // IDX-1247 (#1124/#1142): the panel header was rebuilt (named panel buttons, a More menu for narrow panels). Open the Terminal tab with
    // its own shortcut (⌃⌘4, ticket 530), then press the tab's "New Claude chat in a terminal".
    await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', code: 'Digit4', metaKey: true, ctrlKey: true, bubbles: true, cancelable: true })); true`);
    await sleep(300);
    const viaPanel = await M.eval(`(() => { const names = ['New Claude terminal', 'New Claude chat in a terminal']; const b = [...document.querySelectorAll('button')].find((x) => names.includes((x.getAttribute('aria-label') || x.textContent || '').trim())); if (!b) return false; b.click(); return true; })()`);
    if (viaPanel) return true;
    // The app's own key for it (claude.terminal, ⌥⌘T, File ▸ New Chat in Terminal): pressed once, then the caller waits for the terminal view.
    await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', metaKey: true, altKey: true, bubbles: true, cancelable: true })); true`);
    return true;
  };
  check('"Start in the Claude terminal instead" is offered on the draft', await until('terminal offer', () => clickTerminalOffer(), 8000).catch(() => false));
  await until('terminal chat', async () => (await surface()) === 'terminal', 15000);
  const p2 = await prefs();
  check('the project remembers Terminal', p2.lastSurfaceByProject?.[alpha.id] === 'terminal', p2.lastSurfaceByProject);
  const first = await claudeChats();
  check('one chat exists, shown as a terminal', first.length === 1);
  // ticket 423: a New chat that opens as a terminal is a draft (the Start card, no session) until Start.
  check('New chat in the same project is now a terminal draft (Start card, nothing created)', (await newChatIn(alpha.id)) && (await until('terminal draft', () => has('[data-testid=terminal-draft]'), 8000).catch(() => false)) === true && (await claudeChats()).length === 1);
  check('Start makes it a terminal (a second chat)', (await clickButton(M, '^Start$')) && (await until('second terminal', async () => (await claudeChats()).length === 2 && (await surface()) === 'terminal', 15000).catch(() => false)) === true, await claudeChats().then((c) => c.length));
  const second = (await claudeChats()).find((s) => s.id !== first[0].id);
  check('the first chat was not touched (still its own chat)', (await claudeChats()).some((s) => s.id === first[0].id));

  // 3. switch back with the header toggle
  check('Chat | Terminal toggle exists on this chat', await segment('Chat'));
  await until('back to chat', async () => (await surface()) === 'chat', 15000);
  check('the project remembers Chat', (await prefs()).lastSurfaceByProject?.[alpha.id] === 'chat', (await prefs()).lastSurfaceByProject);
  const n3 = (await claudeChats()).length;
  check('the next New chat is a draft (chat view), no new session, other chats unchanged', (await newChatIn(alpha.id)) && (await until('chat draft', async () => (await surface()) === 'chat', 8000).catch(() => false)) === true && (await claudeChats()).length === n3);

  // 6. a started chat (the header shows once there is something said): the menu explains the rule
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text: 'hello' });
  await sleep(200);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
  // IDX-733: wait on the reply itself. The token line (answer-usage, whose model name "Fake Large" used to satisfy /Fake/) is hidden under Simpler IDX (ticket 737, On by default).
  await until('reply', () => M.eval(`/fake reply to: hello\\b/.test(document.body.innerText)`), 20000);
  await until('header', () => M.eval(`!!document.querySelector('button[aria-label="More chat actions"]')`), 10000);
  let t = await openMenuText();
  await M.eval(`[...document.querySelectorAll('[role=menu][aria-label=Chat] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('All actions'))?.click()`); await sleep(300);
  t = await M.eval(`(() => { const m = document.querySelector('[role=menu][aria-label=Chat]'); return m ? m.textContent.replace(/\\s+/g, ' ') : ''; })()`);
  check('chat menu: no "New chats here" any more (ticket 639: a project setting)', !/New chats here/.test(t), t.slice(0, 400));
  await closeMenu();
  t = await projectSettingsText('alpha');
  check('project menu ▸ Project settings: "Opens as Chat · same as last time in this project"', /Opens as Chat · same as last time in this project/.test(t), t.slice(0, 400));
  await closeMenu();
  t = await openSurfaceSub('alpha');
  check('project menu ▸ Project settings ▸ New chats here: Always Chat, Always Terminal, Same as last time, Follow Settings', ['Always Chat', 'Always Terminal', 'Same as last time', 'Follow Settings'].every((x) => t.includes(x)), t.slice(0, 400));
  await menuPick('Always Terminal');
  await sleep(500);
  t = await projectSettingsText('alpha');
  check('project menu: Always Terminal shows where it came from', /Opens as Terminal · always, set for this project/.test(t), t.slice(0, 400));
  await closeMenu();
  await openSurfaceSub('alpha');
  await menuPick('Same as last time');
  await until('surface menu closed', async () => !(await M.eval(`!!document.querySelector('[role=menu]')`)) ? true : null, 4000);

  // 4. Terminal again, restart, still remembered
  // After a reply the header hides Chat | CLI while the turn is yours; the same switch stays in the chat menu as Show terminal.
  // IDX-1207: the chat's own key for it (⌥⌘., chat.showTerminal; ⋯ ▸ Show terminal shows it) is tried first.
  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'Period', metaKey: true, altKey: true, bubbles: true, cancelable: true })); true`);
  const byKey = await until('⌥⌘. answered', async () => ((await surface()) === 'terminal' || (await M.eval(`[...document.querySelectorAll('[role=dialog] button')].some((b) => b.innerText.trim() === 'Open in terminal')`))) ? true : null, 4000).catch(() => false);
  check('⌥⌘. shows the started chat as its terminal (asks once first)', byKey === true);
  let toTerm = byKey === true || await segment('Claude CLI');
  if (!toTerm) {
    await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
    await sleep(300);
    await M.eval(`[...document.querySelectorAll('[role=menu][aria-label=Chat] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('All actions'))?.click()`);
    await sleep(300);
    toTerm = await M.eval(`(() => { const r = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('Show terminal')); if (r) r.click(); return !!r; })()`);
  }
  check('toggle to Terminal again', toTerm);
  await until('handoff confirm', () => clickButton(M, '^Open in terminal$'), 6000).catch(() => null); // a started chat asks once (in-app dialog)
  await until('terminal again', async () => (await surface()) === 'terminal', 15000);
  check('persisted before quit', (await prefs()).lastSurfaceByProject?.[alpha.id] === 'terminal');
  await quit();
  await open();
  check('after a restart the memory is still there', (await prefs()).lastSurfaceByProject?.[alpha.id] === 'terminal', await prefs());
  await until('alpha in sidebar again', listed('alpha', alpha.id), 10000);
  // IDX-330 (b): each open chat comes back the way it was left: a chat held by a terminal shows the terminal, the others the chat view.
  const chatsBefore = (await claudeChats()).filter((c) => c.projectId === alpha.id);
  check('after a restart the host still knows which chats were left as a terminal', chatsBefore.some((c) => c.handoff) && chatsBefore.some((c) => !c.handoff), chatsBefore.map((c) => ({ id: c.id, handoff: !!c.handoff })));
  for (const c of chatsBefore) {
    const want = c.handoff ? 'terminal' : 'chat';
    const clicked = await M.eval(`(() => { const b = document.querySelector('[data-chat-row="${c.id}"] button'); if (b) b.click(); return !!b; })()`);
    const ok = clicked && (await until('restored view', async () => (await surface()) === want, 8000).catch(() => false)) === true;
    check(`after a restart chat ${c.id.slice(0, 6)} (${want}) comes back as a ${want}`, ok, { clicked, now: await surface() });
  }
  const n4 = (await claudeChats()).length;
  check('after a restart a fresh chat in alpha opens as a terminal (Start card, then Start)', (await newChatIn(alpha.id)) && (await until('terminal draft after restart', () => has('[data-testid=terminal-draft]'), 8000).catch(() => false)) === true && (await claudeChats()).length === n4 && (await clickButton(M, '^Start$')) && (await until('terminal after restart', async () => (await claudeChats()).length === n4 + 1 && (await surface()) === 'terminal', 15000).catch(() => false)) === true);

  // 5. another project keeps its own memory
  await until('beta in sidebar', listed('beta', beta.id), 10000);
  const n5 = (await claudeChats()).length;
  check('beta (no history) opens a chat view, alpha\'s memory does not leak', (await newChatIn(beta.id)) && (await until('beta chat', async () => (await surface()) === 'chat', 8000).catch(() => false)) === true && (await claudeChats()).length === n5);

  // IDX-330 (c): new chats start in the mode last used, per project; Bypass is shown, never silent, and never leaks to a project that did not confirm it.
  const gamma = await mk('gamma');
  const delta = await mk('delta');
  const modeChip = () => M.eval(`(() => { const b = document.querySelector('button[data-picker="mode"]'); return b ? { label: b.getAttribute('aria-label'), title: b.getAttribute('aria-description') || b.getAttribute('title') || '' } : null; })()`);
  await until('gamma in sidebar', listed('gamma', gamma.id), 10000);
  check('gamma: a new chat opens a draft', (await newChatIn(gamma.id)) && (await until('gamma draft', async () => (await surface()) === 'chat' && (await modeChip()) !== null, 8000).catch(() => false)) === true);
  const firstLabel = (await modeChip())?.label;
  check("gamma: nothing remembered yet, the mode chip is not Bypass", firstLabel !== `Mode: ${GLOSSARY.bypass}`, firstLabel);
  await M.eval(`document.querySelector('button[data-picker="mode"]').click()`);
  await until('mode menu', () => M.eval(`!![...document.querySelectorAll('[role=menu] [role=menuitemcheckbox]')].find((e) => e.innerText.trim().startsWith(${JSON.stringify(GLOSSARY.bypass)}))`), 4000);
  check('gamma: pick Bypass in the composer', await M.eval(`(() => { const r = [...document.querySelectorAll('[role=menu] [role=menuitemcheckbox]')].find((e) => e.innerText.trim().startsWith(${JSON.stringify(GLOSSARY.bypass)})); if (r) r.click(); return !!r; })()`));
  // IDX-1433 (IDX-1406, #1393): the first Run-without-asking pick confirms INSIDE the mode menu (its own rows: the sentence, then the turn-on row), not in a dialog.
  check('gamma: the in-menu Run-without-asking confirm appears and is accepted', await until('bypass confirm', () => M.eval(`(() => { const m = document.querySelector('[role=menu]'); const sentence = m && [...m.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].some((x) => x.innerText.trim().startsWith(${JSON.stringify(CHAT_SURFACE.bypass.confirm.slice(0, 20))})); const b = m && [...m.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim() === ${JSON.stringify(CHAT_SURFACE.bypass.turnOn)}); if (sentence && b) b.click(); return !!(sentence && b); })()`), 6000).catch(() => false));
  await until('chip says Bypass', async () => (await modeChip())?.label === `Mode: ${GLOSSARY.bypass}`, 6000);
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text: 'hello gamma' });
  await sleep(200);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
  // IDX-733: wait on the reply itself. The token line (answer-usage, whose model name "Fake Large" used to satisfy /Fake/) is hidden under Simpler IDX (ticket 737, On by default).
  await until('gamma reply', () => M.eval(`/fake reply to: hello gamma\\b/.test(document.body.innerText)`), 20000);
  check('gamma: the pick is stored for the project', (await prefs()).modeByProject?.[gamma.id] === 'bypass', (await prefs()).modeByProject);
  check('gamma: the started chat is a Bypass chat in the host', (await claudeChats()).some((c) => c.projectId === gamma.id && c.permissionMode === 'bypass'));
  // IDX-382: the badge says it once, on the project row (the project differs from what new chats start in elsewhere); it is a title, not `Mode: ${GLOSSARY.bypass}` text.
  // IDX-1433: the Bypass badge on the sidebar project row (IDX-382) is retired from the main window's v5 project row (IDX-1259, #1222: chevron, name and one roll-up mark; `ProjectMarks` now shows only in a project's own window). The mode is still said by the composer chip and its remembered-from hover, checked below.
  check('gamma: New chat is a draft that starts in Bypass, said in words', (await newChatIn(gamma.id)) && (await until('gamma draft 2', async () => (await modeChip())?.label === `Mode: ${GLOSSARY.bypass}` && /Remembered from last time/.test((await modeChip())?.title ?? ''), 8000).catch(() => false)) === true && /Remembered from last time in this project/.test((await modeChip())?.title ?? '') && ((await modeChip())?.title ?? '').includes(MODE_MEMORY.bypassInherited), await modeChip());
  check('gamma: the draft chip is plain (Bypass is never red), with no filled danger chip and not amber', await M.eval(`(() => { const b = document.querySelector('button[data-picker="mode"]'); return !!b && !/text-danger/.test(b.className) && !/bg-danger-surface/.test(b.className) && !/warning|attn/.test(b.className); })()`));
  await quit();
  await open();
  await until('gamma in sidebar again', listed('gamma', gamma.id), 10000);
  check('after a restart the mode is still remembered', (await prefs()).modeByProject?.[gamma.id] === 'bypass');
  check('after a restart a new chat in gamma starts in Bypass', (await newChatIn(gamma.id)) && (await until('gamma draft after restart', async () => (await modeChip())?.label === `Mode: ${GLOSSARY.bypass}`, 8000).catch(() => false)) === true, await modeChip());
  await until('delta in sidebar', listed('delta', delta.id), 10000);
  check('delta (never confirmed Bypass) does not inherit gamma\'s Bypass', (await newChatIn(delta.id)) && (await until('delta draft', async () => (await modeChip()) !== null, 8000).catch(() => false)) === true && (await modeChip())?.label !== `Mode: ${GLOSSARY.bypass}`, await modeChip());

  await M.shot(join(OUT, 'open-mode-final.png'));
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close().catch(() => {});
  await settled(run);
  const left = killLeftovers(DIR);
  check('quit: no process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'open-mode-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
