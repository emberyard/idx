#!/usr/bin/env node
// Stop chat and "what closing means" live check (ticket 232): run before a release that touches chat processes, the chat menu,
// the sidebar rows or closing (⌘W, tabs, windows), after `pnpm build`.
//
//   node scripts/live/stop-chat-check.mjs [outDir]      (pnpm live:stopchat)
//
// Hidden scratch IDX Dev, the REAL Claude driver on scripts/live/fake-claude-sdk.mjs (one process per chat, writes the transcript so a
// stopped chat really resumes; `!hold` leaves a turn running = a busy chat), scratch data dir and HOME, CDP only; never the user's data, Keychain or screen.
//   1. a chat that has been used is live (filled dot); Stop chat in its sidebar row menu ends its process now, keeps the row,
//      dims the dot with the hover text, and the menu then says "Already stopped"; the next message resumes the same conversation.
//   2. a busy chat (a turn is running) is not stopped by Stop chat: a confirm opens (Keep going = nothing happens; Stop chat = stops).
//   3. the chat menu, the row menu and ⌘K all offer Stop chat; Help ▸ What Closing Means… opens the help (text checked).
//   4. what closing really does (the facts the help text states): ⌘W on an idle chat ends its process; ⌘W on a busy chat does not;
//      closing a project tab and closing a window stop the idle chats of that project (a busy one keeps running; ticket 299).
//   5. nothing was deleted or archived by any of it.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_STOP } from '../../packages/protocol/src/config.ts';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, untilGone, openAllProjects, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args[0] && !args[0].startsWith('--') ? args[0] : mkdtempSync(join(tmpdir(), 'idx-stopchat-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-stopchat-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const body = readFileSync(join(ROOT, 'scripts/live/fake-claude-sdk.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${body}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(LOG, '');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_CLAUDE_LOG: LOG,
  IDX_CHAT_IDLE_STOP_MS: String(60 * 60_000), // the idle stop must not interfere with what is checked here
  FAKE_CLI_MB: '20',
};
const ps = () => execFileSync('ps', ['-axo', 'pid=,pgid=,rss=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], pgid: +m[2], rssKb: +m[3], command: m[4] }));
/** The chat CLIs that run now (the fake claude, not its --version / auth probes). */
const cliNow = () => ps().filter((r) => r.command.includes(`${BIN}/claude`) && !/--version|\bauth\b/.test(r.command));
const logEvents = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const pidOf = (providerId) => logEvents().filter((e) => e.event === 'start' && e.sessionId === providerId).at(-1)?.pid;
const alive = (pid) => pid !== undefined && cliNow().some((r) => r.pid === pid);

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20_000);
  const mk = (n) => { const path = join(DIR, 'projects', n); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'README.md'), '# hi\n'); return host.call('project.create', { path }); };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  const chat = async (project, text) => {
    const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
    await host.call('session.send', { id: s.id, input: { text } });
    await until(`reply in ${s.id}`, async () => (await host.call('session.messages', { id: s.id })).messages.some((m) => m.role === 'assistant'), 30_000);
    return host.call('session.list', { projectId: project.id }).then((l) => l.find((x) => x.id === s.id));
  };
  const A = await chat(alpha, 'hello A');
  const B = await chat(alpha, 'hello B');
  const C = await chat(alpha, 'hello C');
  const D = await chat(beta, 'hello D');
  await until('four CLIs', () => cliNow().length === 4, 8000);
  check('setup: four chats, four running CLIs', cliNow().length === 4, cliNow().map((r) => r.command.slice(0, 80)));

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 2`));
  const T = (code) => M.eval(`(() => { const t = window.__idxTest; const s = t.getState(); ${code} })()`);
  const openChat = async (pid, sid) => { await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(sid)})`); await sleep(700); };
  const key = (k, mods = '') => M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ${mods} bubbles: true }))`);
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500);
  await openChat(alpha.id, A.id);
  const dot = (id) => M.eval(`(() => { const d = document.querySelector('[data-chat-row="${id}"] [role=img]'); return d ? { stopped: d.hasAttribute('data-stopped'), title: d.getAttribute('aria-description') || d.getAttribute('title'), label: d.getAttribute('aria-label') } : null; })()`);
  const liveInStore = () => T(`return JSON.stringify(Object.keys(s.live).sort())`).then(JSON.parse);
  const rowMenu = async (id) => {
    await key('Escape');
    // The row's … is "Chat actions". Stop chat sits under More. The hint is the row's tooltip, not a second line.
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button[aria-label="Chat actions"]')?.click()`);
    await sleep(350);
    await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => (x.innerText || '').trim().startsWith('All actions'))?.click()`);
    await sleep(300);
    return M.eval(`(() => {
      const row = document.querySelector('[data-chat-row="${id}"]');
      const buttons = row ? [...row.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')) : ['no-row'];
      const items = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].map((x) => (x.innerText || '').trim().slice(0, 60));
      const i = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => /^Stop$/.test((x.innerText || '').trim().split('\\n')[0]));
      if (!i) return { disabled: true, text: '', buttons, items };
      const text = (i.innerText + ' ' + (i.getAttribute('title') || '') + ' ' + (i.getAttribute('aria-description') || '')).replace(/\\s+/g, ' ').trim();
      return { disabled: i.getAttribute('aria-disabled') === 'true' || i.hasAttribute('data-disabled'), text, buttons, items };
    })()`);
  };
  const clickMenuItem = (re) => M.eval(`(() => { const i = [...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => new RegExp(${JSON.stringify(re)}).test((x.innerText || '').trim().split('\\n')[0])); i?.click(); return !!i; })()`);
  const closeMenu = async () => { await key('Escape'); await sleep(250); };
  const dialogText = () => M.eval(`(() => { const d = document.querySelector('[role=dialog]'); return d ? d.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);
  const rows = async (id) => (await host.call('session.list', {})).find((x) => x.id === id);

  // ---- 1. Stop chat on an idle chat ----
  check('sidebar: every chat that runs is a filled dot (nothing reads as stopped)', (await liveInStore()).length === 4 && !(await dot(A.id))?.stopped && !(await dot(B.id))?.stopped, { live: await liveInStore() });
  const pidA = pidOf(A.providerSessionId);
  check('setup: the fake CLI of chat A is running', alive(pidA), { pidA });
  const mem0 = cliNow().reduce((a, r) => a + r.rssKb, 0);
  const itemA = await rowMenu(A.id);
  check('row menu: Stop chat is there, enabled, with "Frees memory, keeps it in the list"', itemA && !itemA.disabled && itemA.text.includes(CHAT_STOP.copy.menuHint), itemA);
  await clickMenuItem('^Stop$');
  await until('A stopped', () => !alive(pidA), 8000).catch(() => undefined);
  check('Stop chat: the process of that chat is gone within seconds, the other three keep running', !alive(pidA) && cliNow().length === 3, { n: cliNow().length });
  check('Stop chat: memory comes back (the CLIs together use less)', cliNow().reduce((a, r) => a + r.rssKb, 0) < mem0, { before: mem0, after: cliNow().reduce((a, r) => a + r.rssKb, 0) });
  // Ticket 1183: one leading glyph. The stopped sentence is the row hover text, not a second mark.
  const dA = await until('stopped hover', () => M.eval(`(() => { const b = document.querySelector('[data-chat-row="${A.id}"] button'); const t = b?.getAttribute('aria-description') ?? ''; return t.includes(${JSON.stringify(CHAT_STOP.copy.stoppedTitle)}) ? t : null; })()`), 8000).catch(() => null);
  check('sidebar: the stopped chat stays in the list as a quiet outline with the hover text, the others stay filled', typeof dA === 'string' && dA.includes(CHAT_STOP.copy.stoppedTitle) && !(await dot(B.id))?.stopped, { dA, live: await liveInStore() });
  const toast1 = await M.eval(`[...document.querySelectorAll('[role=status]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  check('Stop chat: a toast says it stays in the list and resumes with the next message', toast1.some((t) => t.includes('stays in the list')), toast1);
  const aAfter = await rows(A.id);
  check('Stop chat: the chat is not archived, not errored, history intact', aAfter && !aAfter.archived && aAfter.status !== 'error' && (await host.call('session.messages', { id: A.id })).messages.length >= 2, aAfter);
  const itemA2 = await rowMenu(A.id);
  // ticket 632 (menus audit): a stopped chat has no Stop chat row (left out, not dimmed).
  check('row menu: a stopped chat has no Stop chat row', !itemA2?.text, itemA2);
  await closeMenu();
  await host.call('session.send', { id: A.id, input: { text: 'hello again A' } });
  await until('A resumed', async () => logEvents().some((e) => e.event === 'start' && e.sessionId === A.providerSessionId && e.pid !== pidA), 15_000);
  await until('A dot filled', async () => (await dot(A.id))?.stopped === false ? true : null, 8000);
  const aResumed = await rows(A.id);
  check('resume: the next message starts it again with the same conversation (claude --resume <same id>), dot filled again', aResumed.providerSessionId === A.providerSessionId && (await dot(A.id))?.stopped === false && (await liveInStore()).includes(A.id),
    { provider: aResumed.providerSessionId, dot: await dot(A.id) });

  // ---- 2. a busy chat asks first ----
  await host.call('session.send', { id: B.id, input: { text: '!hold' } });
  await until('B is working', async () => (await rows(B.id)).status === 'working', 15_000);
  const pidB = pidOf(B.providerSessionId);
  const itemB = await rowMenu(B.id);
  check('row menu: a busy chat still offers Stop chat (it will ask)', itemB && !itemB.disabled, itemB);
  await clickMenuItem('^Stop$');
  const dlg = await until('stop confirm', async () => {
    const t = await dialogText();
    return t && t.includes(CHAT_STOP.copy.confirmTitle) ? t : null;
  }, 8000).catch(() => null);
  check('busy chat: Stop chat opens a confirm that says why and nothing is stopped yet', dlg && dlg.includes(CHAT_STOP.copy.confirmTitle) && dlg.includes(CHAT_STOP.copy.confirmWhy('working')) && alive(pidB), { dlg, alive: alive(pidB) });
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /Keep going/.test(b.innerText))?.click()`);
  await untilGone('stop confirm', dialogText, 4000);
  check('busy chat: Keep going leaves it running and the dialog closes', alive(pidB) && (await dialogText()) === null, { alive: alive(pidB) });
  await rowMenu(B.id); await clickMenuItem('^Stop$'); await sleep(700);
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => new RegExp('^' + ${JSON.stringify(CHAT_STOP.copy.confirmStop)}).test(b.innerText.trim()))?.click()`);
  await until('B stopped', () => !alive(pidB), 8000).catch(() => undefined);
  const bAfter = await rows(B.id);
  check('busy chat: after the confirm it stops, stays in the list, not archived', !alive(pidB) && bAfter && !bAfter.archived, { alive: alive(pidB), b: { status: bAfter?.status, archived: bAfter?.archived } });
  log(`note: a chat that was mid-turn and was stopped reads "${bAfter?.status}"`);

  // ---- 3. the other ways in ----
  await openChat(alpha.id, C.id);
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`); await sleep(350);
  const hdr = await M.eval(`(() => { const m = document.querySelector('[role=menu][aria-label=Chat]'); const items = [...(m?.querySelectorAll('[role=menuitem], [role=listbox] [role=option]') ?? [])].map((x) => x.innerText.replace(/\\s+/g, ' ').trim()); return { items }; })()`);
  // ticket 639: What closing means… left the chat menu for Help (menu bar); Stop chat stays at the end of the top level while the chat runs.
  await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`); await sleep(300);
  const more = await M.eval(`[...(document.querySelector('[role=menu][aria-label=Chat]')?.querySelectorAll('[role=menuitem], [role=listbox] [role=option]') ?? [])].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
  check('chat menu: Stop chat is under More; What closing means is not in it (Help has it)', more.some((t) => /^Stop\b/.test(t) && /memory|Stays in the list/.test(t)) && !hdr.items.some((t) => t.startsWith('What closing means')) && !more.some((t) => t.startsWith('What closing means')), { hdr, more });
  await key('Escape'); await sleep(300);
  const helpItem = await run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const help = Menu.getApplicationMenu().items.find((i) => i.role === 'help' || i.label === 'Help'); const it = help.submenu.items.find((i) => /^What Closing Means/.test(i.label)); if (it) it.click(); return it ? it.label : null; })()`).catch((e) => String(e));
  check('Help ▸ What Closing Means… is in the menu bar', helpItem === 'What Closing Means…', helpItem);
  await sleep(500);
  const help = await dialogText();
  check('help: "What closing means" opens with the ⌘W, tab/window, Stop chat, Archive and Quit rows', help && CHAT_STOP.closing.rows.every((r) => help.includes(r.label)) && help.includes('Nothing here deletes a chat'), help?.slice(0, 200));
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /Got it/.test(b.innerText))?.click()`); await sleep(400);
  await key('k', 'metaKey: true,'); await sleep(500);
  await M.eval(`(() => { const i = document.querySelector('[role=dialog] input, input[role=combobox]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Stop'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(500);
  const pal = await M.eval(`[...document.querySelectorAll('[role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim())`);
  check('⌘K: "Stop chat" is offered for the chat in front', pal.some((t) => /\bStop\b/.test(t) && /frees memory|Stays in the list/i.test(t)), pal);
  await key('Escape'); await sleep(300);
  // Dim state survives a reload (the renderer asks the host which chats run).
  await M.eval('location.reload()');
  await until('sidebar after reload', () => M.eval(`document.querySelectorAll('[data-project-row], [data-this-project]').length >= 2`), 20_000);
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(600);
  const liveReload = await liveInStore();
  check('reload: the window learns again which chats run (A, C, D yes; B no)', liveReload.includes(A.id) && liveReload.includes(C.id) && liveReload.includes(D.id) && !liveReload.includes(B.id), liveReload);

  // ---- 4. what closing really does ----
  await openChat(alpha.id, C.id);
  const pidC = pidOf(C.providerSessionId);
  await key('w', 'metaKey: true,');
  await until('idle chat process ended', () => !alive(pidC), 8000).catch(() => undefined);
  check('⌘W on an idle chat: the view closes AND its process ends; the chat is still in the list', !alive(pidC) && (await rows(C.id)) && !(await rows(C.id)).archived && !(await liveInStore()).includes(C.id), { alive: alive(pidC) });
  await key('t', 'metaKey: true, shiftKey: true,'); await sleep(900);
  const reopened = await T(`return s.activeSessionByProject[${JSON.stringify(alpha.id)}] ?? null`);
  check('⌘⇧T: reopens the chat (its view); the process starts again only with the next message', reopened === C.id && !alive(pidC) && !(await liveInStore()).includes(C.id), { reopened });
  // ⌘W on a busy chat
  await host.call('session.send', { id: A.id, input: { text: '!hold' } });
  await until('A is working', async () => (await rows(A.id)).status === 'working', 15_000);
  const pidA2 = logEvents().filter((e) => e.event === 'start' && e.sessionId === A.providerSessionId).at(-1).pid;
  await openChat(alpha.id, A.id);
  await key('w', 'metaKey: true,');
  check('⌘W on a busy chat (a turn is running): the view closes, the process keeps running', await hold('busy chat keeps running', () => alive(pidA2), 1500), { alive: alive(pidA2) });
  // closing a project tab / a window
  const pidD = pidOf(D.providerSessionId);
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(beta.id)}, ${JSON.stringify(D.id)})`); await sleep(700);
  await M.eval(`window.__idxTest.actions.closeProject(${JSON.stringify(beta.id)})`);
  await until('project tab closed the idle chat', () => !alive(pidD), 8000).catch(() => undefined);
  check('closing a project tab: the idle chat of that project stops (like ⌘W) and stays in the list, not archived (ticket 299)', !alive(pidD) && !(await liveInStore()).includes(D.id) && !!(await rows(D.id)) && !(await rows(D.id)).archived, { alive: alive(pidD) });
  // the chat comes back with the next message; then closing the project's window stops it again, and a busy chat of that window would not
  await host.call('session.send', { id: D.id, input: { text: 'back again' } });
  await until('D runs again', async () => (await liveInStore()).includes(D.id) && (await rows(D.id)).status !== 'working', 20_000);
  const pidD2 = logEvents().filter((e) => e.event === 'start' && e.sessionId === D.providerSessionId).at(-1).pid;
  await M.eval(`window.__idxTest.actions.openProjectWindow(${JSON.stringify(beta.id)})`);
  await until('project window', async () => (await run.main.eval('__idxWindows.list()')).some((w) => w.id !== first.id) ? true : null, 8000).catch(() => null);
  const wins = await run.main.eval('__idxWindows.list()');
  const projWin = wins.find((w) => w.id !== first.id);
  if (projWin) {
    await run.main.eval(`__idxWindows.close(${JSON.stringify(projWin.id)})`);
    await until('window close stopped the idle chat', () => !alive(pidD2), 8000).catch(() => undefined);
  }
  check('closing a window: the idle chats of its project stop; the chat stays in the list (ticket 299)', !!projWin && !alive(pidD2) && !!(await rows(D.id)) && !(await rows(D.id)).archived, { opened: !!projWin, alive: alive(pidD2) });

  // A held turn never ends by itself (and the fake ignores an interrupt): stop those chats so the app can quit cleanly.
  for (const x of [A, B, C, D]) await host.call('processes.stop', { sessionId: x.id }).catch(() => undefined);
  await sleep(500);

  // ---- 5. nothing deleted ----
  const all = await host.call('session.list', { includeArchived: true });
  check('nothing was deleted or archived by any of this: all four chats are still there, none archived', [A, B, C, D].every((x) => all.some((y) => y.id === x.id && !y.archived)), all.map((x) => [x.id.slice(0, 6), x.archived]));
  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('run completed', false, String(err?.stack ?? err).slice(0, 700));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  for (let i = 0; i < 20 && ps().some((r) => r.command.includes(DIR)); i++) await sleep(250);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'stopchat-results.json'), JSON.stringify({ checks: list }, null, 2));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
