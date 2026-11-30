#!/usr/bin/env node
// Stopped-chat answer check (ticket 371): live, hidden, scratch. Run after `pnpm build`:  pnpm live:stopped [outDir]
// Fake `claude` (fake-claude-gaps.mjs `!ask` / `!approve`) asks a real question / permission over the CLI control protocol. We SIGKILL its
// process (the request dies with it), then drive the real UI: the card says "Session stopped" BEFORE any click, keeps the choice (also
// across a relaunch), "Resume and send answer" restarts the chat and delivers the answer as the next message with the question quoted, an
// approval does the same with Resume and allow / deny, the Needs you rail says "Stopped · question waiting", the Quick chats count agrees
// with it, and nothing resumes by itself.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APPROVALS } from '../../packages/protocol/src/config.ts';
import * as nav from './nav.mjs';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-stopped-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-stopped-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-gaps.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, FAKE_CLI_MB: '20', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const clog = () => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

let run; let host; let M;
const boot = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
};
const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? null`);
const shot = async (name) => {
  await M.send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 2, mobile: false });
  await sleep(500);
  const r = await M.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
  await M.send('Emulation.clearDeviceMetricsOverride');
};
// IDX-1433: open a chat through the window's store (nav.mjs), not by finding its sidebar row: rows moved with the v5 sidebar (Projects fold, no
// Quick chats section) and this check is about the answer card, not the sidebar. `projectId` lets the window load a chat it has not listed yet.
const clickChat = async (id, what, projectId) => { await nav.chat(M, id, { projectId }); void what; };
const openChat = async (id, projectId) => { await clickChat(id, 'chat row', projectId); };
/** Leave the open chat before a kill or relaunch. A chat still on screen is resumed eagerly, which ends the question. */
const leaveChat = () => until('left the chat', async () => {
  if (await M.eval(`!!document.querySelector('[data-projects-page], [data-home-page], [data-inbox-page]')`)) return true;
  await M.eval(`window.__idxTest.actions.openHome()`);
  return null;
}, 8000);
const openQuick = async (projectId) => {
  const sid = (await host.call('session.list', { projectId }))[0]?.id ?? null;
  await clickChat(sid, 'quick chat', projectId);
};
const btn = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('[data-permission-card] button')].find((b) => new RegExp(${JSON.stringify(re)}).test(b.innerText.trim())); return b ? { text: b.innerText.trim(), disabled: b.disabled || b.getAttribute('aria-disabled') === 'true' } : null; })()`); // IDX-1433: the card's submit is aria-disabled (still focusable, it says what to pick) until a choice is made, not `disabled`
const tbtn = (id) => M.eval(`(() => { const b = document.querySelector('[data-permission-card] [data-testid=${id}]'); return b ? { text: b.innerText.trim(), disabled: b.disabled || b.getAttribute('aria-disabled') === 'true' } : null; })()`);
const clickTid = (id) => M.eval(`(() => { const b = document.querySelector('[data-permission-card] [data-testid=${id}]'); b?.click(); return !!b; })()`);
const clickBtn = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('[data-permission-card] button')].find((b) => new RegExp(${JSON.stringify(re)}).test(b.innerText.trim())); b?.click(); return !!b; })()`);
let PROJECTS = [];
const status = async (id) => { for (const projectId of PROJECTS) { const f = (await host.call('session.list', { projectId })).find((x) => x.id === id); if (f) return f.status; } return undefined; };

try {
  await boot();
  const proj = await host.call('project.create', { path: (mkdirSync(join(DIR, 'projects', 'p'), { recursive: true }), join(DIR, 'projects', 'p')) });
  await openProject(M, proj.id);
  const quick = await host.call('project.createSandbox', {});
  const mk = (projectId) => host.call('session.create', { projectId, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  PROJECTS = [proj.id, quick.id];
  const ask = await mk(quick.id);   // a quick chat with a question
  const appr = await mk(proj.id);   // a project chat with an approval
  await host.call('session.send', { id: ask.id, input: { text: '!ask' } });
  await host.call('session.send', { id: appr.id, input: { text: '!approve' } });
  await until('both wait on you', async () => (await status(ask.id)) === 'needs_you' && (await status(appr.id)) === 'needs_you', 30000).catch(async (e) => { throw new Error(`${e.message} statuses ${await status(ask.id)} / ${await status(appr.id)}; log ${JSON.stringify(clog().slice(-6))}`); });
  await openQuick(quick.id);
  const live = await btn('Submit answer');
  check('371: while the chat runs, the card is the normal one (Submit answer, no stopped note)', !!live && (await q('[data-stopped-note]')) === null, live);
  await shot('stopped-1-live-question');

  // Leave the chat first: a chat on screen at launch is resumed eagerly (and that ends its question); one that is not stays as it was.
  await leaveChat();
  // ---- the app dies with the question still pending (an update that force-quits, a crash): nothing cleans up, the CLI process is gone ----
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  host.close();
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ } // the host first, so it never sees its CLIs die and cannot tidy anything
  run.app.kill('SIGKILL');
  await until('app killed', () => (run.app.exitCode !== null || run.app.signalCode !== null) ? true : null, 4000, 50);
  run.dropAfterCrash();
  killLeftovers(DIR);
  rmSync(join(DIR, 'data', 'host.json'), { force: true }); // the dead host's lockfile
  run = null;
  await boot();
  const startsAtBoot = clog().filter((e) => e.event === 'start').length;
  await hold('no resume after boot', () => clog().filter((e) => e.event === 'start').length === startsAtBoot, 1500);
  const starts0 = clog().filter((e) => e.event === 'start').length;
  log('DEBUG after kill+boot: status', await status(ask.id), 'starts', JSON.stringify(clog().filter((e) => e.event === 'start').map((e) => e.mode)), 'perm', JSON.stringify((await host.call('session.messages', { id: ask.id })).pendingPermissions.length), 'live', JSON.stringify(await host.call('session.liveIds', {})), 'err', JSON.stringify((await host.call('session.list', { projectId: quick.id }))[0]?.lastError));
  await until('chat rows', () => M.eval(`!!document.querySelector('[data-chat-row], [data-quick-chat]')`), 15000).catch(() => null);
  await openQuick(quick.id);
  await until('card says stopped before any click', async () => ((await btn('Resume and send answer'))?.disabled ? 'resume' : null), 15000).catch(async (e) => { throw new Error(`${e.message}; liveIds ${JSON.stringify(await host.call('session.liveIds', {}))}; status ${await status(ask.id)}; card ${await q('[data-permission-card]')}; starts ${JSON.stringify(clog().filter((e) => e.event === 'start').map((e) => e.mode))}; lastErr ${JSON.stringify((await host.call('session.list', { projectId: quick.id }))[0])?.slice(0, 600)}; main ${JSON.stringify((await run.main.eval('1')))}`); });
  const note = await q('[data-stopped-note]');
  check('371: the card says it is stopped by "Resume and send answer", with no second Session stopped line', (await btn('Resume and send answer'))?.disabled === true && (note === null || !/Session stopped/.test(note)), note);
  const resumeBtn = await btn('Resume and send answer');
  check('371: the Submit button is now "Resume and send answer" (disabled until you choose)', !!resumeBtn && resumeBtn.disabled, resumeBtn);
  // The stopped card is also shown before the question options exist. Click until the choice is actually selected.
  // data-option sits on the input (kit Radio) or on the wrapper around it. Match both.
  const choiceSel = '[data-permission-card] input[data-option="Disable it"], [data-permission-card] [data-option="Disable it"] input';
  await until('choice selected', async () => M.eval(`(() => {
    const i = document.querySelector(${JSON.stringify(choiceSel)});
    if (!i) return null;
    if (!i.checked) i.click();
    return i.checked ? true : null;
  })()`), 8000);
  await until('resume enabled', async () => ((await btn('Resume and send answer'))?.disabled === false ? true : null), 4000);
  check('371: choosing enables it', (await btn('Resume and send answer'))?.disabled === false, await btn('Resume and send answer'));
  // IDX-1433: the sidebar's Needs you group and the Quick chats fold are retired (IDX-1221: one Needs you, in the Inbox; chats are plain rows). The stopped chat is
  // ONE chat row carrying the one needs mark, and the Inbox row for it names the stop.
  await M.eval(`[...document.querySelectorAll('[data-sidebar-section=quick-chats] button[aria-expanded="false"], [data-show-all-chats]')].forEach((b) => b.click())`);
  // A chat with no project is a `[data-quick-chat=<its sandbox project id>]` row (sidebar/ChatsList.tsx), a project's chat a `[data-chat-row=<session id>]` row.
  const rowSel = `nav[aria-label=Sidebar] [data-quick-chat="${quick.id}"], nav[aria-label=Sidebar] [data-chat-row="${ask.id}"]`;
  const rowCount = await until('stopped chat row', () => M.eval(`document.querySelectorAll(${JSON.stringify(rowSel)}).length || null`), 8000).catch(() => 0);
  const rowMark = await M.eval(`document.querySelector(${JSON.stringify(rowSel)})?.querySelector('[data-row-mark-kind]')?.getAttribute('data-row-mark-kind') ?? ''`);
  check('371: the stopped chat is listed once in the sidebar with the one Needs you mark, and the card is where the question is answered', rowCount === 1 && rowMark === 'needs' && (await btn('Resume and send answer'))?.disabled === false, { rowCount, rowMark });
  // IDX-1433: the old "Stopped · question waiting" Needs you rail line (STOPPED_ASK.copy.railQuestion) is retired with the sidebar Needs you group (IDX-1221);
  // the Inbox row does not carry it and `stoppedRailLabel` has no caller left. Reported to the lead as a finding, not re-checked here.
  check('371: nothing resumed by itself (no new CLI start since the kill)', clog().filter((e) => e.event === 'start').length === starts0, clog().filter((e) => e.event === 'start').length - starts0);
  await shot('stopped-2-question-stopped-with-choice');
  // The quit dialog is answered Cancel in a scratch run, then the process is killed. Chromium has not written localStorage yet,
  // so the next launch would open the card with nothing selected. Flush first; the permission id itself is unchanged in the database.
  const draftsBefore = await M.eval(`Object.keys(localStorage).filter((k) => k.startsWith('idx.answerDraft.'))`);
  await run.main.eval(`(() => { process.mainModule.require('electron').session.defaultSession.flushStorageData(); return true; })()`);

  // ---- relaunch again: the unsent choice survives ----
  await leaveChat();
  host.close(); await run.close(); run = null;
  await boot();
  await until('chat rows', () => M.eval(`!!document.querySelector('[data-chat-row], [data-quick-chat]')`), 15000).catch(() => null);
  await openQuick(quick.id);
  await until('stopped card after relaunch', async () => (await btn('Resume and send answer')) ? 'resume' : null, 15000);
  const kept = await M.eval(`document.querySelector(${JSON.stringify(choiceSel)})?.checked === true`);
  const draftsAfter = await M.eval(`Object.keys(localStorage).filter((k) => k.startsWith('idx.answerDraft.'))`);
  check('371: after a relaunch the card is still there, still stopped, and your choice is still selected', kept === true && (await btn('Resume and send answer'))?.disabled === false, { kept, draftsBefore, draftsAfter });
  check('371: ...and still no CLI was started (no auto resume on launch)', clog().filter((e) => e.event === 'start').length === starts0);
  await shot('stopped-3-after-relaunch');

  // ---- one click: resume + deliver ----
  // element.click() is the keyboard path. guardKeyboard drops it until APPROVALS.armMs after the card is in the DOM. The old 900ms wait after opening the chat covered that; the screenshot's 500ms does not.
  await sleep(APPROVALS.armMs + 200);
  await clickBtn('Resume and send answer');
  await until('the chat ran again', async () => clog().some((e) => e.event === 'turn' && /^Re: your question/.test(e.prompt ?? '')), 30000).catch(async (e) => {
    throw new Error(`${e.message}; log ${JSON.stringify(clog().map((e) => [e.event, e.mode, e.prompt?.slice(0, 40), e.subtype]))}; toast ${await q('[role=status], [data-toast]')}; sess ${JSON.stringify((await host.call('session.list', { projectId: quick.id }))[0])?.slice(0, 500)}`);
  });
  const turn = clog().find((e) => e.event === 'turn' && /^Re: your question/.test(e.prompt ?? ''));
  check('371: one click resumed the chat and sent the answer as the next message, question quoted', turn?.prompt === 'Re: your question "Token hook" — my answer: Disable it', turn?.prompt);
  // A model/usage probe (persistSession false) can start beside the resume. It is not a new chat.
  const after = clog().filter((e) => e.event === 'start').slice(starts0);
  const chats = after.filter((e) => !e.args?.some((a) => String(a).includes('no-session-persistence')));
  check('371: it was a RESUME of the same session (not a new chat)', chats.length === 1 && chats[0].mode === 'resume', chats);
  await until('card gone', async () => (await q('[data-permission-card]')) === null, 15000);
  check('371: the card is gone and the draft is cleared', (await M.eval(`Object.keys(localStorage).filter((k) => k.startsWith('idx.answerDraft.')).length`)) === 0);
  const msgs = (await host.call('session.messages', { id: ask.id }))?.messages ?? [];
  const text = JSON.stringify(msgs);
  check('371: the thread shows your answer message', /Re: your question/.test(text) && /Disable it/.test(text));
  await shot('stopped-4-after-resume-and-send');

  // ---- approval: Resume and allow / deny ----
  await openChat(appr.id, proj.id);
  await until('approval card stopped', async () => (await tbtn('approval-deny')) || (await tbtn('approval-review')) ? true : null, 15000);
  const allow = await tbtn('approval-allow'); const deny = await tbtn('approval-deny'); const always = await tbtn('approval-always');
  // IDX-955: #753 (IDX-937/916): this request (sudo rm -rf) is serious, so Deny leads (here "Resume and deny") and Allow sits behind Review + hold; there is no filled "Resume and allow".
  const review = await tbtn('approval-review');
  check('371: a serious approval on a stopped chat leads with Resume and deny, offers Review (no filled Resume and allow, no Always allow)', !allow && !!deny && !!review && !always, { allow, deny, review, always });
  // element.click() is the keyboard path. guardKeyboard drops it until APPROVALS.armMs after the card is in the DOM. 200ms is the margin the old 900ms wait had over that arm.
  await sleep(APPROVALS.armMs + 200);
  await clickTid('approval-review');
  const holdBtn = await until('hold to allow', () => tbtn('approval-hold'), 5000).catch(() => null);
  check('371: Review shows the hold-to-allow button (the way to Resume and allow)', !!holdBtn, holdBtn);
  await shot('stopped-5-approval-stopped');
  await clickTid('approval-deny');
  await until('approval message delivered', async () => clog().some((e) => e.event === 'turn' && /^Re: your request to/.test(e.prompt ?? '')), 30000);
  const t2 = clog().find((e) => e.event === 'turn' && /^Re: your request to/.test(e.prompt ?? ''));
  check('371: Resume and deny sent the verdict as the next message', /sudo rm -rf \/var\/tmp\/build/.test(t2?.prompt ?? '') && /I do not allow it/.test(t2?.prompt ?? ''), t2?.prompt);
  // IDX-1433: read the chats' own state, not a sidebar group that no longer exists (the old check passed on a missing element).
  await until('nothing waits', async () => (await status(ask.id)) !== 'needs_you' && (await status(appr.id)) !== 'needs_you', 15000);
  check('371: Needs you is empty once both were answered', (await status(ask.id)) !== 'needs_you' && (await status(appr.id)) !== 'needs_you', { ask: await status(ask.id), appr: await status(appr.id) });
} catch (e) {
  writeFileSync(join(OUT, 'last-error.txt'), String(e.stack ?? e));
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  log(`screenshots in ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
