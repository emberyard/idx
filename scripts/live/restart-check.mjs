#!/usr/bin/env node
// Restart-resume check (IDX-422): live, hidden scratch IDX Dev, fake CLIs only (no sign-in, no model call), CDP/RPC only.
//
//   pnpm build && scripts/live/live-lock.sh restart pnpm live:restart [outDir]
//
// Phase CHAT (fake claude = scripts/live/fake-claude-sendnow.mjs, chat view):
//   1. CRASH (host + app SIGKILLed) with chat A mid-turn, chat W waiting on an approval, chat Q finished, two projects open as tabs.
//      After the relaunch: both projects are tabs again in the same order with the same project in front; A is marked "Interrupted by
//      restart" (Continue), W is marked waiting (no Continue; its request is asked again), Q is untouched; NOTHING was sent by itself.
//      Continue sends the restart note exactly once (a second press and a second call send nothing); the chat resumed the SAME session.
//   2. QUIT mid-turn (the real quit guard, answered "Quit Anyway"): the guard text says the work is marked and can be continued; after the
//      relaunch A is marked again; Continue sends the note once more.
//   3. AUTO-CONTINUE on: after a crash A (was working) carries on by itself, once; W (was waiting) is NOT continued and still has its request.
// Phase TERMINAL (fake claude TUI = scripts/live/fake-claude-hooks.mjs on PATH; hooks drive the status):
//   4. CRASH with terminal chat A working and terminal chat B finished: the tabs come back, A shows the banner, B does not; nothing is typed
//      before Continue; Continue types the note and Enter into A's CLI exactly once (B's CLI gets nothing).
import { DatabaseSync } from 'node:sqlite';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, TIP_OF, clickButton, clickClaudeTerminalStart, clickProjectNewChat, hold, hostRpc, killLeftovers, launch, log, openProject, revealChatRow, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

// The note names the task when the person's last message is known (RESTART_RESUME.noteForTask), so it is matched by how both forms open.
const NOTE = readFileSync(join(ROOT, 'packages/protocol/src/config.ts'), 'utf8').match(/noteStart: '([^']+)'/)?.[1];
if (!NOTE) throw new Error('RESTART_RESUME.noteStart not found in config.ts');
const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-restart-'));
mkdirSync(OUT, { recursive: true });
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const only = process.env.IDX_RESTART_ONLY; // 'chat' | 'terminal'

let run; let host; let M; let DIR; let BIN; let ENV; let LOG; let CTL;
const clog = () => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const sess = async (id) => (await host.call('session.list', { includeArchived: true })).find((s) => s.id === id);
/** The fake CLI logs by the CLI's own session id: map an IDX chat to it. */
const noteTurns = async (id) => { const p = id === undefined ? undefined : (await sess(id))?.providerSessionId; return clog().filter((e) => e.event === 'turn' && e.full.replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '').startsWith(NOTE) /* IDX-662: measured figures may ride ahead */ && (p === undefined || e.sessionId === p)); };
const startsOf = async (id) => { const p = (await sess(id))?.providerSessionId; return clog().filter((e) => e.event === 'start' && e.sessionId === p); };
const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? null`);
const shot = async (name) => {
  await M.send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const r = await M.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
  await M.send('Emulation.clearDeviceMetricsOverride');
};

let autoOn = false; // phase 3 only
const boot = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  // IDX-1433: Carry on after a restart is ON by default now (config-control autoContinueInterrupted, default true). Phases 1 and 2 test the manual Continue, so the setting is stored Off before the first kill (it persists across relaunches); phase 3 turns it on.
  if (!autoOn) await host.call('settings.set', { autoContinueInterrupted: false });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
};
/** The app dies without any cleanup (a crash, a force-quit during an update): host first, so it never sees its CLIs die. */
const crash = async () => {
  await hold('host stays up while the layout is saved', async () => {
    try { return process.kill(await run.main.eval('__idxWindows.hostPid()'), 0) || true; } catch { return false; }
  }, 1200);
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  host.close();
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  await until('app killed', () => (run.app.exitCode !== null || run.app.signalCode !== null) ? true : null, 4000, 50);
  run.dropAfterCrash();
  killLeftovers(DIR);
  rmSync(join(DIR, 'data', 'host.json'), { force: true });
  run = null;
};
const newDir = (name) => {
  DIR = realpathSync(mkdtempSync(join(tmpdir(), `idx-restart-${name}-`)));
  BIN = join(DIR, 'bin'); CTL = join(DIR, 'ctl'); LOG = join(DIR, 'fake-claude.jsonl');
  for (const d of [BIN, CTL, join(DIR, 'home')]) mkdirSync(d, { recursive: true });
};
const install = (script) => {
  writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', script), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, 'claude'), 0o755);
};
const openChat = async (id) => {
  // A waiting chat is pinned in Needs you (`data-needs-row`) and may be absent from the capped project list.
  const present = () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button, [data-needs-row="${id}"] button')`);
  if (!(await present())) {
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await M.eval(`[...document.querySelectorAll('[data-show-all-chats]')].forEach((b) => b.click())`);
  }
  await until('chat row', present, 10000);
  await M.eval(`(document.querySelector('[data-chat-row="${id}"] button') || document.querySelector('[data-needs-row="${id}"] button')).click()`);
  await sleep(900);
};
const glyph = (id) => M.eval(`(async () => { ${TIP_OF} const row = document.querySelector('[data-chat-row="${id}"]'); if (!row) return null; const g = row.querySelector('[data-glyph]'); const btn = row.querySelector('button'); const desc = btn?.getAttribute('aria-description') ?? ''; return { glyph: g?.getAttribute('data-glyph') ?? null, title: desc || (g ? await __tipOf(g) : ''), label: g?.getAttribute('aria-label') ?? null }; })()`);
const windowState = async () => { const w = (await host.call('window.list', {}))[0]; return { projectIds: w.projectIds, activeProjectId: w.activeProjectId, activeSessionByProject: w.layout.activeSessionByProject ?? {} }; };

// ============================== CHAT PHASE ==============================
async function chatPhase() {
  newDir('chat');
  install('fake-claude-sendnow.mjs');
  ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, IDX_LIVE_ALLOW_DIALOGS: 'working or waiting|are working' };
  await boot();
  const mkp = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); return host.call('project.create', { path }); };
  const P1 = await mkp('alpha'); const P2 = await mkp('beta');
  await openProject(M, P1.id); await openProject(M, P2.id);
  const mk = (projectId) => host.call('session.create', { projectId, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const A = await mk(P1.id); const W = await mk(P1.id); const Q = await mk(P2.id);
  await host.call('session.send', { id: Q.id, input: { text: 'finished work' } });
  await until('Q finished', async () => (await sess(Q.id))?.status !== 'working', 20000);
  await host.call('session.send', { id: A.id, input: { text: '!long:600000' } });
  await host.call('session.send', { id: W.id, input: { text: '!ask' } });
  await until('A working, W waiting', async () => (await sess(A.id))?.status === 'working' && (await sess(W.id))?.status === 'needs_you', 30000);
  await openChat(Q.id); // P2 in front, Q in front
  await until('P2 and Q are in front in the saved layout', async () => { const w = await windowState(); return w.activeProjectId === P2.id && w.activeSessionByProject[P2.id] === Q.id; }, 10000).catch(() => undefined);
  const before = await windowState();
  log('before the crash:', JSON.stringify(before), 'A', A.id.slice(0, 8), 'W', W.id.slice(0, 8), 'Q', Q.id.slice(0, 8));
  check('setup: two projects are open as tabs, a project and a chat are in front', before.projectIds.length === 2 && before.activeProjectId === P2.id && before.activeSessionByProject[P2.id] === Q.id, before);
  await sleep(300); // W and A are not the chat in front of their project: nothing resumes them at launch
  const startsBefore = clog().filter((e) => e.event === 'start').length;

  // ---- 1. crash ----
  await crash();
  await boot();
  const after = await until('restored tabs', async () => {
    const w = await windowState();
    return JSON.stringify(w.projectIds) === JSON.stringify(before.projectIds) && w.activeProjectId === before.activeProjectId ? w : null;
  }, 8000).catch(() => windowState());
  log('restore detail', JSON.stringify({ before, after }));
  check('1 restore: the same projects reopen as tabs, in the same order, with the same project in front', JSON.stringify(after.projectIds) === JSON.stringify(before.projectIds) && after.activeProjectId === before.activeProjectId, { before, after });
  check('1 restore: the chat in front of each project is remembered', after.activeSessionByProject[P2.id] === Q.id, after.activeSessionByProject);
  const a1 = await sess(A.id); const w1 = await sess(W.id); const q1 = await sess(Q.id);
  check('1 mark: the chat that was working is marked Interrupted by restart (working), idle now', a1.restartInterrupt?.was === 'working' && a1.status === 'idle', a1);
  check('1 mark: the chat that was waiting on an approval is marked (waiting)', w1.restartInterrupt?.was === 'waiting', w1);
  check('1 mark: the finished chat is not marked', q1.restartInterrupt === undefined, q1);
  check('1 nothing was sent by itself (auto-continue stored Off for this phase)', (await noteTurns()).length === 0);
  void startsBefore;
  await openProject(M, P1.id);
  await revealChatRow(M, A.id);
  await until('A glyph', async () => (await glyph(A.id)) !== null, 15000);
  const g = await glyph(A.id);
  // ticket 1159: no hollow mark. The row's description says why (one channel). An idle chat still has no "stopped" glyph.
  check('1 sidebar: the interrupted chat uses the quiet outline shape with its own tooltip (one channel per meaning)', g !== null && (g.glyph === null || g.glyph === 'stopped') && /Interrupted by restart/.test(g.title ?? ''), g);
  const gq = await glyph(Q.id).catch(() => null);
  check('1 sidebar: the finished chat keeps its normal shape', gq === null || gq.glyph !== 'stopped' || !/Interrupted/.test(gq.title ?? ''), gq);
  await openChat(A.id);
  await until('restarted row', () => q('[data-notice=restarted]'), 15000);
  const row = await q('[data-notice=restarted]');
  check('1 chat view: the calm row "Interrupted by restart" with Continue and Dismiss', /Interrupted by restart/.test(row ?? '') && /Continue/.test(row ?? '') && /Dismiss/.test(row ?? ''), row);
  await shot('restart-1-interrupted-row');
  await openChat(W.id);
  // The open request card already says Resume. A second "Interrupted by restart" row would say the same fact twice, so the row stays off while the card is open (RestartedRow).
  await until('W permission card', () => M.eval(`!!document.querySelector('[data-permission-card]')`), 15000);
  const wrow = await q('[data-notice=restarted]');
  const cont = await M.eval(`!!document.querySelector('[data-action=continue-restart]')`);
  check('1 chat view (was waiting): the row has no Continue; the request is asked again (stopped card), nothing answered for you', wrow === null && cont === false, { wrow, cont });
  check('1 chat view (was waiting): the pending request is still there to answer', (await M.eval(`!!document.querySelector('[data-permission-card]')`)) === true, null);
  await shot('restart-2-waiting-row');
  await openChat(A.id);
  const startsA0 = (await startsOf(A.id)).length;
  await until('Continue button on chat A', () => M.eval(`!!document.querySelector('[data-notice=restarted] [data-action=continue-restart]')`), 10000).catch(async () => { throw new Error(`no Continue on chat A: ${JSON.stringify(await M.eval(`document.querySelector('[data-notice=restarted]')?.outerHTML.slice(0, 300) ?? [...document.querySelectorAll('[data-notice]')].map((n) => n.getAttribute('data-notice'))`))}`); });
  await M.eval(`document.querySelector('[data-notice=restarted] [data-action=continue-restart]').click()`);
  await until('note delivered', async () => (await noteTurns(A.id)).length >= 1, 30000);
  check('1 Continue: the restart note was sent exactly once', await hold('one note', async () => (await noteTurns(A.id)).length === 1, 1500));
  const resumed = (await startsOf(A.id)).slice(startsA0);
  check('1 Continue: it resumed the SAME session (a --resume start of its own id), no new chat', resumed.length >= 1 && resumed.every((e) => (e.args ?? []).some((a) => /^--resume\b/.test(a))), resumed);
  check('1 Continue: the mark is cleared and the row has no buttons', (await sess(A.id)).restartInterrupt === undefined && (await M.eval(`!document.querySelector('[data-notice=restarted] [data-action=continue-restart]')`)), null);
  const again = await host.call('session.continueAfterRestart', { id: A.id });
  const stayed = await hold('second continue sends nothing', async () => (await noteTurns(A.id)).length === 1, 800);
  check('1 Continue again (second press / second window): sends nothing', again.sent === false && stayed, { again, n: (await noteTurns(A.id)).length });
  const text = JSON.stringify((await host.call('session.messages', { id: A.id }))?.messages ?? []);
  check('1 the note is in the chat as the next message', text.includes(NOTE));
  await shot('restart-3-after-continue');

  // ---- 2. quit mid-turn through the real guard ----
  await host.call('session.send', { id: A.id, input: { text: '!long:600000' } });
  await until('A working again', async () => (await sess(A.id))?.status === 'working', 20000);
  await run.main.eval(`(() => { const { dialog } = process.mainModule.require('electron'); const fs = process.mainModule.require('fs'); dialog.showMessageBox = async (...a) => { const o = a.find((x) => x && typeof x === 'object' && !x.webContents) ?? {}; fs.writeFileSync(${JSON.stringify(join(DIR, 'quit-asked.json'))}, JSON.stringify([{ message: o.message, detail: o.detail, buttons: o.buttons }])); return { response: 0, checkboxChecked: false }; }; })()`);
  const app = run.app;
  await run.main.send('Runtime.evaluate', { expression: '__idxWindows.quit()' }).catch(() => undefined);
  // The main process closes its inspector within a second of quit(): the guard's question is written to a file by the stub, not read back.
  for (let i = 0; i < 100; i++) { if (existsSync(join(DIR, 'quit-asked.json'))) break; await sleep(100); }
  const asked = existsSync(join(DIR, 'quit-asked.json')) ? JSON.parse(readFileSync(join(DIR, 'quit-asked.json'), 'utf8')) : null;
  run.main.close();
  for (let i = 0; i < 60 && app.exitCode === null && app.signalCode === null; i++) await sleep(500);
  if (!asked || (app.exitCode === null && app.signalCode === null)) log('quit debug: asked', JSON.stringify(asked), 'exit', app.exitCode, app.signalCode, 'app output tail:', run.output().slice(-1200).replace(/\n/g, ' | '));
  check('2 quit: the guard listed the working chat and says it will be marked Interrupted by restart and can be continued', !!asked && /working or waiting/.test(asked[0].message ?? '') && /Interrupted by restart/.test(asked[0].detail ?? '') && /Continue/.test(asked[0].detail ?? ''), asked);
  check('2 quit: the app quit once confirmed', app.exitCode !== null || app.signalCode !== null, { exit: app.exitCode, signal: app.signalCode });
  host.close(); run.dropAfterCrash(); run = null;
  killLeftovers(DIR);
  const relaunchedAt = Date.now();
  await boot();
  const a2 = await until('marked after quit', async () => {
    const s = await sess(A.id);
    return s?.restartInterrupt?.was === 'working' && s.status === 'idle' ? s : null;
  }, 8000).catch(() => sess(A.id));
  check('2 relaunch after a quit: the chat is marked again (snapshot written before the host stopped it)', a2.restartInterrupt?.was === 'working' && a2.status === 'idle', a2);
  check('2 the mark was written AT QUIT (before the host stopped its chats), not guessed at the next launch', a2.restartInterrupt !== undefined && a2.restartInterrupt.at < relaunchedAt, { at: a2.restartInterrupt?.at, relaunchedAt });
  check('2 relaunch after a quit: nothing was sent by itself', (await noteTurns(A.id)).length === 1, (await noteTurns(A.id)).length);
  const c2 = await host.call('session.continueAfterRestart', { id: A.id });
  await until('second note', async () => (await noteTurns(A.id)).length >= 2, 30000);
  check('2 Continue after the quit: one more note, exactly once', c2.sent === true && await hold('still two notes', async () => (await noteTurns(A.id)).length === 2, 1200), (await noteTurns(A.id)).length);

  // ---- 3. auto-continue ----
  await host.call('settings.set', { autoContinueInterrupted: true });
  autoOn = true;
  await host.call('session.send', { id: A.id, input: { text: '!long:600000' } });
  await until('A working (3)', async () => (await sess(A.id))?.status === 'working', 20000);
  const W2 = await mk(P1.id);
  await host.call('session.send', { id: W2.id, input: { text: '!ask' } });
  await until('W2 waiting', async () => (await sess(W2.id))?.status === 'needs_you', 20000);
  await crash();
  // IDX-1433: more than RESTART_RESUME.loop.maxLaunches (3) starts inside 10 minutes holds auto-continue as "app-loop"; this run has already started the app three times (restore, crash, quit),
  // so the fourth start is cleared of that history here, to test the switch and not the loop guard (the guard has its own unit test, restart-resume.test.ts).
  { const db = new DatabaseSync(join(DIR, 'data', 'idx.db')); db.prepare("DELETE FROM settings WHERE key = 'restart.launches'").run(); db.close(); }
  await boot();
  await until('auto-continued A', async () => (await noteTurns(A.id)).length >= 3, 40000).catch(() => null);
  check('3 auto-continue (setting on): the chat that was working carried on by itself, exactly once', await hold('still three notes', async () => (await noteTurns(A.id)).length === 3, 2500), { notes: (await noteTurns(A.id)).length, mark: (await sess(A.id)).restartInterrupt });
  const w3 = await sess(W2.id);
  check('3 auto-continue: the chat that was waiting on an approval was NOT continued (asked again, never answered for you)', (await noteTurns(W2.id)).length === 0 && w3.restartInterrupt?.was === 'waiting' && w3.status === 'needs_you', { n: (await noteTurns(W2.id)).length, w3 });
  await host.call('settings.set', { autoContinueInterrupted: false });
  autoOn = false;
  await shot('restart-4-auto-continued');
  host.close();
  await run.close().catch(() => undefined);
  run = null;
}

// ============================ TERMINAL PHASE ============================
async function terminalPhase() {
  newDir('term');
  install('fake-claude-hooks.mjs');
  ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_HOOK_CTL: CTL, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
  await boot();
  await skipIntro(M);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const alpha = await host.call('project.create', { path });
  await openProject(M, alpha.id);
  const fire = (tid, body) => appendFileSync(join(CTL, `${tid}.cmd`), `${JSON.stringify(body)}\n`);
  const tlog = (tid) => { try { return readFileSync(join(CTL, `${tid}.log`), 'utf8'); } catch { return ''; } };
  const typed = (tid) => tlog(tid).split('\n').filter((l) => l.startsWith('stdin ')).map((l) => JSON.parse(l.slice(6)));
  const claudeChats = async () => (await host.call('session.list', { includeArchived: true })).filter((s) => s.kind === 'claude');
  const newChat = () => clickProjectNewChat(M, alpha.id);
  await until('sidebar', async () => (await clickButton(M, '^Expand alpha$')) || (await M.eval(`!!document.querySelector('[data-new-chat-in="${alpha.id}"]')`)), 10000);
  await sleep(500);
  await until('new chat', () => newChat(), 8000);
  await until('draft', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`), 8000);
  // The composer menu is gone. The same start is the terminal panel button, then the test action behind it.
  const startTerminal = () => M.eval(`(async () => {
    window.__idxTest.actions.openPanel('terminal');
    const b = [...document.querySelectorAll('button')].find((x) => /New Claude/.test((x.getAttribute('aria-label') || x.innerText || '')));
    if (b) { b.click(); return true; }
    const s = await window.__idxTest.actions.startClaudeTerminal();
    return !!s;
  })()`);
  check('4 setup: start chat A in the Claude terminal', await until('terminal offer', startTerminal, 8000).catch(() => false));
  await until('terminal A', () => M.eval(`!!document.querySelector('[data-testid=chat-terminal]')`), 15000);
  await sleep(500);
  // A second terminal chat is the same start again. Opening a plain new chat first leaves a composer draft, not a terminal.
  await startTerminal();
  await until('terminal B', async () => (await claudeChats()).length >= 2 && (await M.eval(`!!document.querySelector('[data-testid=chat-terminal]')`)), 15000);
  const [A, B] = (await claudeChats()).sort((x, y) => x.createdAt - y.createdAt);
  const tid = async (s) => until('terminal id', async () => (await sess(s.id))?.handoff?.terminalId, 15000);
  const tA = await tid(A); const tB = await tid(B);
  await until('fakes started', () => tlog(tA).includes('post SessionStart') && tlog(tB).includes('post SessionStart'), 15000);
  fire(tA, { hook_event_name: 'UserPromptSubmit' });
  await until('A working', async () => (await sess(A.id))?.status === 'working', 10000);
  fire(tB, { hook_event_name: 'UserPromptSubmit' });
  await until('B working', async () => (await sess(B.id))?.status === 'working', 10000);
  fire(tB, { hook_event_name: 'Stop' });
  await until('B done', async () => (await sess(B.id))?.status === 'done', 10000);
  log('terminal chats: A', A.id.slice(0, 8), tA.slice(0, 8), 'B', B.id.slice(0, 8), tB.slice(0, 8));
  const startsA = (tlog(tA).match(/post SessionStart/g) ?? []).length;
  await crash();
  // the fake CLI replays its control file from the top when it starts: an old UserPromptSubmit would make the resumed chat work again
  for (const t of [tA, tB]) writeFileSync(join(CTL, `${t}.cmd`), '');
  await boot();
  const marked = await until('terminal mark', async () => {
    const a = await sess(A.id);
    return a?.restartInterrupt?.was === 'working' ? a : null;
  }, 8000).catch(() => null);
  const aa = marked ?? await sess(A.id); const bb = await sess(B.id);
  check('4 mark: the terminal chat that was working is marked Interrupted by restart; the finished one is not', aa.restartInterrupt?.was === 'working' && bb.restartInterrupt === undefined, { a: aa.restartInterrupt, b: bb.restartInterrupt });
  check('4 mark: both chats still belong to their terminal tabs (same tab ids)', aa.handoff?.terminalId === tA && bb.handoff?.terminalId === tB, { a: aa.handoff, b: bb.handoff });
  await openProject(M, alpha.id);
  await until('chat row A', () => M.eval(`!!document.querySelector('[data-chat-row="${A.id}"] button')`), 15000).catch(async () => { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(600); });
  await openChat(A.id);
  await until('banner on A', () => M.eval(`!!document.querySelector('[data-testid=restarted-banner]')`), 20000).catch(async (e) => { log('banner debug:', await M.eval(`document.body.innerText.slice(0, 600).replace(/\\s+/g, ' ')`), JSON.stringify(await sess(A.id)).slice(0, 500), 'terminal in chat:', await M.eval(`!!document.querySelector('[data-testid=chat-terminal]')`)); await shot('restart-debug-no-banner'); throw e; });
  await until('A CLI resumed in its tab', () => (tlog(tA).match(/post SessionStart/g) ?? []).length > startsA, 25000);
  const banner = await until('banner text', async () => {
    const t = await q('[data-testid=restarted-banner]');
    return /Interrupted by restart/.test(t ?? '') ? t : null;
  }, 8000).catch(() => q('[data-testid=restarted-banner]'));
  check('4 terminal chat: the banner says Interrupted by restart with a Continue action', /Interrupted by restart/.test(banner ?? '') && /continue/i.test(banner ?? ''), banner);
  check('4 terminal chat: nothing is typed into the CLI before Continue', typed(tA).every((s) => !s.includes('IDX restarted')), typed(tA));
  await shot('restart-5-terminal-banner');
  await M.eval(`document.querySelector('[data-testid=restarted-banner] [data-action=continue-restart]').click()`);
  // The host types the note, waits terminalTypeDelayMs (600), then writes Enter as its own chunk so the CLI does not treat them as one paste. Sampling the instant the note appears misses that Enter.
  await until('note typed then Enter', () => { const t = typed(tA); return t.some((s) => s.includes(NOTE)) && t.some((s) => s === '\r'); }, 20000).catch(() => null);
  const ta = typed(tA);
  check('4 Continue: the note was typed into A\'s CLI exactly once, followed by Enter', ta.filter((s) => s.includes(NOTE)).length === 1 && ta.some((s) => s === '\r'), ta);
  check('4 Continue: the finished chat B\'s CLI got nothing', typed(tB).every((s) => !s.includes('IDX restarted')), typed(tB));
  check('4 Continue: the mark is cleared', (await sess(A.id)).restartInterrupt === undefined);
  const again = await host.call('session.continueAfterRestart', { id: A.id });
  check('4 Continue again: nothing more is typed', await hold('note stays once', async () => again.sent === false && typed(tA).filter((s) => s.includes(NOTE)).length === 1, 1500), again);
  await shot('restart-6-terminal-after-continue');
  host.close();
  await run.close().catch(() => undefined);
  run = null;
}

try {
  if (only !== 'terminal') await chatPhase();
  if (only !== 'chat') await terminalPhase();
} catch (e) {
  writeFileSync(join(OUT, 'last-error.txt'), String(e.stack ?? e));
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 700));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = DIR ? killLeftovers(DIR) : [];
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  log(`screenshots in ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
