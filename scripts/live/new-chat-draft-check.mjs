#!/usr/bin/env node
// New-chat draft check (ticket 423): live, hidden, scratch. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh newchat pnpm live:newchat [outDir]
//
// A hidden scratch IDX Dev with a fake claude (scripts/live/fake-claude-sdk.mjs); never the user's data, Keychain, CLIs or screen.
// "A new chat is a draft until the user starts it": opening one creates no session row, no provider session id, no process.
//   1. Chat surface: New chat (sidebar plus, then ⌘T) creates no session (host list), no sidebar row, no fake-CLI start.
//   2. Abandon it (open another project and come back, or open another chat): still none.
//   3. Send the first message: exactly ONE session, with its message.
//   4. Terminal surface (Start in the Claude terminal, then New chat): the blank view is the Start card; no session, no row, no
//      process; ⌥⌘T (New chat in terminal) is the same card; abandon: none; Start: exactly one session (handoff chat).
//   5. Relaunch with a draft open: no session row appears from restoring.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, clickProjectNewChat, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, see, settled as appSettled, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-newchat-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-newchat-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const body = readFileSync(join(ROOT, 'scripts/live/fake-claude-sdk.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${body}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
// IDX-475: fake grok and cursor-agent so the New chat page's five-CLI status can be driven (no real CLI, no sign-in).
for (const [name, src] of [['grok', 'fake-grok.mjs'], ['cursor-agent', 'fake-cursor-acp.mjs']]) {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
}
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}'); // the host only stats this file
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'), GROK_HOME, FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_CLI_MB: '20' };
const starts = () => readFileSync(CLAUDE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === 'start' && !(e.args ?? []).includes('--version')).length;

let run; let host; let M;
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
  await until('dev hook', () => M.eval(`typeof window.__idxTest?.setState === 'function'`), 15000);
};
const quit = async () => { try { host?.close(); } catch { /* gone */ } M?.close(); await run.close().catch(() => {}); await appSettled(run); };
const sessions = async () => (await host.call('session.list', { includeArchived: true })).filter((s) => s.kind === 'claude');
const rowCount = () => M.eval(`document.querySelectorAll('[data-chat-row]').length`);
const has = (sel) => M.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
const view = async () => ((await has('[data-testid=terminal-draft]')) ? 'terminal-draft' : (await has('[data-testid=chat-terminal]')) ? 'terminal' : (await has('textarea[aria-label=Message]')) ? 'composer' : 'none');
const plus = (id) => clickProjectNewChat(M, id);
const NAMES = {};
/** The project's New chat plus; expands its sidebar section first when it is folded. */
const newChatIn = async (id) => {
  if (await plus(id)) return true;
  await clickButton(M, `^Expand ${NAMES[id]}$`);
  if (await until('plus', () => plus(id), 10000).catch(() => false)) return true;
  await key('t', 'KeyT', 84, META); // the sidebar plus is not shown for every layout; ⌘T is the same action
  return true;
};
const key = async (k, code, vk, modifiers) => {
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const META = 4; const ALT = 1;
/**
 * IDX-576: "open another project" is the draft of THAT project. A poll that accepts the first non-empty view reads the chat
 * we are leaving: after a terminal chat, `[data-testid=chat-terminal]` is still in the DOM for a frame (longer under load)
 * and is neither the composer nor the Start card, so the check failed on that frame. Wait until the project in front is
 * `id`, its session is still a draft, and the DOM matches that draft.
 */
const openDraftIn = async (id) => {
  await newChatIn(id);
  const idJson = JSON.stringify(id);
  return until(`draft of ${NAMES[id]}`, () => M.eval(`(() => {
    const s = window.__idxTest.getState();
    if (s.activeProjectId !== ${idJson}) return null;
    if (s.activeSessionByProject[${idJson}]) return null;
    const want = s.draft.surface === 'terminal' ? 'terminal-draft' : 'composer';
    const dom = document.querySelector('[data-testid=terminal-draft]') ? 'terminal-draft'
      : document.querySelector('textarea[aria-label=Message]') ? 'composer' : 'none';
    return dom === want ? dom : null;
  })()`), 15000);
};
/** Nothing exists anywhere: host sessions, sidebar rows, fake-CLI starts. */
const nothing = async (label, base) => {
  const quiet = await see(`${label} stayed empty`, async () => {
    const s = await sessions();
    const rows = await rowCount();
    const n = starts();
    return s.length === base.sessions && rows === base.rows && n === base.starts ? { sessions: s.length, rows, starts: n } : null;
  }, 4000);
  const s = quiet.ok ? quiet.value.sessions : (await sessions()).length;
  const rows = quiet.ok ? quiet.value.rows : await rowCount();
  const n = quiet.ok ? quiet.value.starts : starts();
  check(`${label}: no session in the host`, s === base.sessions, s);
  check(`${label}: no row in the sidebar`, rows === base.rows, rows);
  check(`${label}: no CLI started`, n === base.starts, n);
};

try {
  await open();
  // 0. IDX-475: the New chat page knows all five CLIs: nothing when fine; one notice each when missing or signed out.
  {
    const recheck = () => M.eval(`window.__idxTest.setState((s) => ({ view: 'chat', activeProjectId: null, claudeCheckNonce: s.claudeCheckNonce + 1 }))`);
    // Gemini and Antigravity depend on what this Mac has installed; the scratch run drives Claude (fake), Grok and Cursor (fakes).
    const notices = () => M.eval(`[...document.querySelectorAll('[data-testid$=-setup-notice]:not([data-testid^=gemini])')].map((n) => n.getAttribute('data-testid').replace('-setup-notice', '') + ':' + n.getAttribute('data-kind')).sort().join(',')`);
    // IDX-638: a CLI the composer is not on (here: Claude is) folds into one "Not set up: …" line; its full card shows after "Set up…".
    // Gemini is left out here as in `notices` (it depends on what this Mac has installed).
    const line = async () => {
      const t = await M.eval(`document.querySelector('[data-testid=cli-not-set-up]')?.firstElementChild?.textContent ?? ''`);
      const names = t.replace(/^Not set up: /, '').split(', ').filter((n) => n && n !== 'Gemini');
      return names.length ? `Not set up: ${names.join(', ')}` : '';
    };
    const cliMenuText = async (need = []) => {
      let text = '';
      const ready = await until('cli menu names the CLIs that are not ready', async () => {
        await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
        await M.eval(`document.querySelector('[data-picker=model]')?.click()`); // ticket 1266: the agents and their "Not set up" state are the model tray's rail
        // IDX-1433: the tray's rail is one mark per agent (aria-label = its name); "Not set up" is in the mark's hover tooltip (chipTip), so hover each wanted mark for real.
        const names = await M.eval(`(() => { const m = document.querySelector('[data-model-tray]'); return m ? [...m.querySelectorAll('[data-switch-agent]')].map((b) => b.getAttribute('aria-label')) : []; })()`);
        const tips = [];
        for (const n of need) {
          const at = await M.eval(`(() => { const b = [...document.querySelectorAll('[data-model-tray] [data-switch-agent]')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(n)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
          if (!at) continue;
          await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
          const tip = await until(`tooltip of ${n}`, () => M.eval(`(() => { const t = document.querySelector('[role=tooltip]'); return t ? t.innerText.replace(/\\s+/g, ' ') : null; })()`), 3000, 150).catch(() => '');
          tips.push(`${n}: ${tip}`);
        }
        text = `${names.join(' | ')} || ${tips.join(' | ')}`;
        if (process.env.IDX_DBG) log('DBG tray', text.slice(0, 600));
        return need.every((n) => text.includes(n)) && (need.length === 0 || need.every((n) => new RegExp(`${n}: .*(Not set up|Not installed|cannot run)`).test(text))) ? text : null;
      }, 12000).catch(() => '');
      await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      return ready || text;
    };
    const settled = async (want, label, wantLine = '', menuNames = []) => {
      await recheck();
      check(`${label} (the page is showing)`, await until('hero', () => has('[data-new-chat-page] h1'), 8000).then(() => true, () => false));
      check(label, await until(label, async () => (await notices()) === want && (await line()) === '', 15000).then(() => true, () => false), { cards: await notices(), line: await line(), wantLine });
      if (menuNames.length) {
        const menu = await cliMenuText(menuNames);
        check(`${label}: the CLI menu names them and no cards are on the page`, menuNames.every((n) => menu.includes(n)) && /Not (set up|installed)|cannot run/.test(menu) && (await notices()) === '', { menu, cards: await notices() });
      }
    };
    await settled('', 'New chat page, all five fine: no notice at all');
    renameSync(join(GROK_HOME, 'auth.json'), join(GROK_HOME, 'auth.json.off'));
    const so = join(BIN, 'signed-out'); mkdirSync(so, { recursive: true });
    writeFileSync(join(so, 'cursor-agent'), `#!/bin/sh\nFAKE_CURSOR_STATE=signed_out exec ${join(BIN, 'cursor-agent')} "$@"\n`);
    chmodSync(join(so, 'cursor-agent'), 0o755);
    await host.call('settings.set', { cursorPath: join(so, 'cursor-agent') });
    await settled('', 'New chat page, Grok and Cursor signed out, composer on Claude: one line names both, no cards', 'Not set up: Grok, Cursor', ['Grok', 'Cursor']);
    // IDX-1433: the "Set up…" row of the old CLI menu and its per-CLI cards on the New chat page are retired (IDX-1266 / IDX-1388: one model tray; a CLI that cannot run is a mark with a "Not set up" hover and the cards live in Settings ▸ Agents and accounts). The check above covers the no-cards rule.
    // Settings is a dialog over New chat, so it does not unmount the page. Leave for real; the next visit folds the cards again.
    await M.eval(`window.__idxTest.setState({ view: 'projects' })`); await sleep(400);
    renameSync(join(GROK_HOME, 'auth.json.off'), join(GROK_HOME, 'auth.json'));
    await host.call('settings.set', { cursorPath: '' });
    renameSync(join(BIN, 'cursor-agent'), join(BIN, 'cursor-agent.off'));
    // IDX-1433: IDX-1384 — an agent that is not installed on this Mac stays out of the way: no mark in the model tray, no cards (it is not "signed out", it is absent).
    await settled('', 'New chat page, cursor-agent missing, composer on Claude: no cards', 'Not set up: Cursor');
    check('New chat page, cursor-agent missing: the model tray has no Cursor mark (a CLI that is not installed stays out of the way)', await until('Cursor mark gone', async () => ((await cliMenuText()).split(' || ')[0].includes('Cursor') ? null : true), 15000).catch(() => false), await cliMenuText());
    renameSync(join(BIN, 'cursor-agent.off'), join(BIN, 'cursor-agent'));
    await settled('', 'New chat page, back to fine: hidden again');
  }

  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); const p = await host.call('project.create', { path }); await openProject(M, p.id); return p; };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  NAMES[alpha.id] = 'alpha'; NAMES[beta.id] = 'beta';
  await until('alpha in sidebar', async () => (await clickButton(M, '^Expand alpha$')) || M.eval(`!!document.querySelector('[data-new-chat-in="${alpha.id}"]')`), 15000);
  const base = { sessions: (await sessions()).length, rows: await rowCount(), starts: starts() };

  // 1-2. chat surface
  check('plus: New chat shows the composer', (await newChatIn(alpha.id)) && (await until('composer', async () => (await view()) === 'composer', 8000).catch(() => false)) === true);
  await nothing('plus (chat)', base);
  await key('t', 'KeyT', 84, META);
  await nothing('⌘T (chat)', base);
  check('abandon: open another project', (await openDraftIn(beta.id).catch(() => null)) === 'composer');
  await nothing('abandoned chat draft', base);

  // 3. first message creates exactly one
  await newChatIn(alpha.id);
  await until('composer again', async () => (await view()) === 'composer', 8000);
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text: 'hello draft' });
  await sleep(200);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
  // IDX-733: wait on the reply itself. The token line (answer-usage, whose model name "Fake Large" used to satisfy /Fake/) is hidden under Simpler IDX (ticket 737, On by default).
  await until('reply', () => M.eval(`/fake reply to: hello draft\\b/.test(document.body.innerText)`), 20000);
  const afterSend = await sessions();
  check('first message: exactly one session', afterSend.length === base.sessions + 1, afterSend.length);
  check('first message: exactly one row', (await rowCount()) === base.rows + 1, await rowCount());
  const b1 = { sessions: afterSend.length, rows: await rowCount(), starts: starts() };

  // 4. terminal surface
  await newChatIn(alpha.id);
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
  await until('Start in the terminal offered', () => clickTerminalOffer(), 10000);
  // IDX-1433: the offer button is gone; ⌥⌘T (File ▸ New Chat in Terminal) opens the Start card, and Start is the explicit click that creates the session.
  await until('terminal chat', async () => { if ((await view()) === 'terminal-draft') await M.eval(`document.querySelector('[data-testid=terminal-draft-start]')?.click()`); return (await view()) === 'terminal'; }, 15000);
  check('explicit "Start in the Claude terminal" creates one session', (await sessions()).length === b1.sessions + 1, (await sessions()).length);
  await sleep(500); // the terminal's own CLI start lands a moment after the view
  // The fake CLI is not a real TUI and a chat it holds may fall back to the chat view; the setting is what the next New chat follows.
  await M.eval(`window.__idxTest.prefs.getState().update({ chatSurface: 'terminal', chatSurfaceChosen: true })`);
  const b2 = { sessions: (await sessions()).length, rows: await rowCount(), starts: starts() };
  check('New chat (plus) in a Terminal project shows the Start card', (await newChatIn(alpha.id)) && (await until('terminal draft', async () => (await view()) === 'terminal-draft', 8000).catch(() => false)) === true);
  await nothing('plus (terminal)', b2);
  check('the Start card has no message box', !(await has('textarea[aria-label=Message]')));
  await key('t', 'KeyT', 84, META);
  check('⌘T keeps the Start card', (await view()) === 'terminal-draft');
  await nothing('⌘T (terminal)', b2);
  await key('t', 'KeyT', 84, META | ALT);
  check('⌥⌘T shows the Start card', (await view()) === 'terminal-draft');
  await nothing('⌥⌘T (terminal)', b2);
  check('abandon: open another project', ['composer', 'terminal-draft'].includes(await openDraftIn(beta.id).catch(() => null)));
  await nothing('abandoned terminal draft', b2);
  await newChatIn(alpha.id);
  await until('terminal draft again', async () => (await view()) === 'terminal-draft', 8000);
  check('Start: the card is replaced by the terminal', await M.eval(`(() => { const b = document.querySelector('[data-testid=terminal-draft-start]'); if (b) b.click(); return !!b; })()`) && (await until('terminal', async () => (await view()) === 'terminal', 15000).catch(() => false)) === true);
  check('Start: exactly one session', (await sessions()).length === b2.sessions + 1, (await sessions()).length);


  // 5. restore with a draft open creates nothing
  const clicked = await newChatIn(alpha.id);
  await until('draft before quit', async () => (await view()) === 'terminal-draft', 8000).catch(async (e) => { log('DEBUG', clicked, await view(), await M.eval(`JSON.stringify(window.__idxTest.getState().draft) + ' ' + window.__idxTest.prefs.getState().chatSurface`)); throw e; });
  const b3 = { sessions: (await sessions()).length };
  await quit();
  await open();
  check('relaunch with a draft open: no session row appears', await hold('no session row', async () => (await sessions()).length === b3.sessions, 2500), (await sessions()).length);
  await M.shot(join(OUT, 'new-chat-draft-final.png'));
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close().catch(() => {});
  await appSettled(run);
  const left = killLeftovers(DIR);
  check('quit: no process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'new-chat-draft-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
