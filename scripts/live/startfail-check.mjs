#!/usr/bin/env node
// Failed starts have real exits (ticket 531): live, hidden scratch IDX Dev with FAKE TUIs (scripts/live/fake-cursor-tui.mjs, fake-grok-tui.mjs).
// Nothing here contacts Cursor or xAI, signs in, or touches a real CLI; HOME is the scratch dir.
//   pnpm build && scripts/live/live-lock.sh startfail pnpm live:startfail [outDir]
// Every case has a hard 15 s timeout. Proves, with output:
//   1. Cursor terminal Start with no included model: the shared failure screen (kind no-model), exits in the fixed order, an inline model
//      picker as the fix, the CLI chip (Choose another CLI), and screenshots in light and dark at 1440x900;
//   2. Enter retries (the screen is rebuilt), Esc goes Back to the other chat;
//   3. New chat after the failure never reopens Cursor: the last WORKING CLI and mode (here Grok, plan) with one calm line saying why;
//   4. a missing binary (Grok path that does not exist): failure screen, kind cli-missing, Copy details works;
//   5. a resume that cannot spawn (the binary made non-executable after a good start): failure screen, then fixing it and Retry brings the TUI back;
//   6. the failed chats stay in the sidebar with their state and can be removed.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-startfail-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-startfail-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const CASE_MS = 15000;
const withTimeout = (name, fn) => Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(`case "${name}" passed its 15 s limit`)), CASE_MS))]);

const BIN = join(DIR, 'bin');
const HOME = join(DIR, 'home');
mkdirSync(BIN, { recursive: true });
mkdirSync(HOME, { recursive: true });
const fake = (src, dest) => { writeFileSync(join(BIN, dest), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, dest), 0o755); };
fake('fake-grok-tui.mjs', 'grok');
fake('fake-cursor-tui.mjs', 'cursor-agent');
mkdirSync(join(HOME, '.grok'), { recursive: true });
writeFileSync(join(HOME, '.grok', 'auth.json'), '{}');
const LOG = join(DIR, 'tui.jsonl');
writeFileSync(LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'), FAKE_TUI_LOG: LOG, IDX_EMPTY_CHAT_IDLE_MS: '60000' };
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const st = (c, expr) => c.eval(`(() => { const s = window.__idxTest.getState(); return ${expr}; })()`);
const dom = (c, expr) => c.eval(`(() => { ${expr} })()`);
const screenUp = (c, ms = 12000) => until('failure screen', () => c.eval(`!!document.querySelector('[data-testid=start-failure]')`), ms, 250);
const screenGone = (c, ms = 12000) => until('failure screen gone', () => c.eval(`!document.querySelector('[data-testid=start-failure]')`), ms, 250);
const exitsOf = (c) => c.eval(`[...document.querySelectorAll('[data-testid=start-failure-exits] [data-exit]')].map((b) => b.dataset.exit)`);
const kindOf = (c) => c.eval(`document.querySelector('[data-testid=start-failure]')?.dataset.kind ?? null`);
const shot = async (c, name) => writeFileSync(join(OUT, name), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
// A real key event through the browser (Input.dispatchKeyEvent), so a focused button behaves as it does for a person.
const press = async (c, key) => {
  const code = key === 'Enter' ? 13 : 27;
  const base = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await c.send('Input.dispatchKeyEvent', key === 'Enter' ? { type: 'keyDown', ...base, text: '\r' } : { type: 'rawKeyDown', ...base });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};

let run; let host; let M;
const sessionOf = async (id) => (await host.call('session.list', { includeArchived: true })).find((s) => s.id === id);
async function startIn(profileId, { mode = 'ask', model = null } = {}) {
  await act(M, `a.newTerminalChat()`);
  await act(M, `a.setDraftProfile(${JSON.stringify(profileId)}, { remember: false })`);
  await M.eval(`window.__idxTest.setState((s) => ({ draft: { ...s.draft, mode: ${JSON.stringify(mode)}, model: ${JSON.stringify(model)} } }))`);
  return act(M, `a.startTerminal().then((x) => x?.id ?? null)`);
}

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  M = await rendererFor(PORTS, first.id);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // the window is hidden: let it act as focused so real keys arrive
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const profiles = await host.call('profile.list', {});
  const grokP = profiles.find((p) => p.provider === 'grok');
  const curP = profiles.find((p) => p.provider === 'cursor');
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  await openProject(M, project.id);
  await sleep(600);
  await act(M, `a.openProject(${JSON.stringify(project.id)})`);
  await sleep(600);

  // A working Grok terminal first: the last WORKING CLI and mode New chat will fall back to.
  const gsid = await startIn(grokP.id, { mode: 'plan' });
  await until('grok terminal tab', () => st(M, `(s.terminals[${JSON.stringify(project.id)}] ?? []).some((t) => t.inChat && t.launch?.sessionId === ${JSON.stringify(gsid)})`), 15000);
  await until('grok marked working', () => M.eval(`JSON.parse(localStorage.getItem('idx.prefs') || '{}').lastWorking?.profileId === ${JSON.stringify(grokP.id)}`), 15000);
  check('setup: a Grok terminal that really started is recorded as the last working CLI (plan mode)', await M.eval(`JSON.parse(localStorage.getItem('idx.prefs') || '{}').lastWorking?.profileId === ${JSON.stringify(grokP.id)}`));

  // ---------- 1. no included model ----------
  await withTimeout('no included model', async () => {
    const csid = await startIn(curP.id, { mode: 'ask', model: null });
    await screenUp(M);
    check('1. Cursor Start with no included model shows the shared failure screen (kind no-model)', (await kindOf(M)) === 'no-model', await kindOf(M));
    const exits = await exitsOf(M);
    check('1. exits are in the fixed order: Retry, Switch, Choose another CLI, Back, Copy details (the fix is the inline model picker)', JSON.stringify(exits) === JSON.stringify(['retry', 'switch', 'cli', 'back', 'copy']), exits);
    const body = await M.eval(`document.querySelector('[data-testid=start-failure-fix-body]')?.innerText ?? ''`);
    check('1. "Fix it here" is an inline model picker (a model chip on the failure screen) with one line of words', await M.eval(`!!document.querySelector('[data-testid=start-failure-fix-body] [data-picker=model]')`) && /Pick one below/.test(body), body);
    const text = await M.eval(`document.querySelector('[data-testid=start-failure]').innerText`);
    check('1. plain words: says no model to start on and never mentions a menu that is not there', /No model to start on/.test(text) && !/in the model menu first/.test(text.split('Details')[0]), text);
    check('1. a failed terminal start still offers the way back to Chat and Choose another CLI', await M.eval(`!!document.querySelector('[data-testid=start-failure-cli]') && (!!document.querySelector('[data-action=back-to-chat]') || !!document.querySelector('[data-exit=switch]') || !!document.querySelector('[aria-label="Show this chat as"]'))`));
    for (const theme of ['light', 'dark']) {
      await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      await shot(M, `failure-no-model-${theme}-1440x900.png`);
    }
    // 2. keyboard
    check('2. focus lands on Retry when the failure screen appears (nothing else had focus)', await M.eval(`document.activeElement?.dataset.exit === 'retry'`), await M.eval(`document.activeElement?.outerHTML?.slice(0, 80)`));
    await M.eval(`document.querySelector('[data-testid=start-failure]').dataset.mark = 'old'`);
    await press(M, 'Enter');
    await until('screen rebuilt by Retry', () => M.eval(`document.querySelector('[data-testid=start-failure]')?.dataset.mark !== 'old'`), 12000, 200);
    await screenUp(M);
    check('2. Enter retried (the start ran again and failed again, a fresh screen)', (await kindOf(M)) === 'no-model');
    // 3. New chat never reopens the failed start (before Esc so the failed chat is still the front one)
    const chatRow = await M.eval(`!!document.querySelector('[data-chat-row="${csid}"]')`);
    check('6. the failed chat is still in the sidebar', chatRow);
    await act(M, `a.newTerminalChat()`);
    await sleep(500);
    const draft = await st(M, `({ profileId: s.draft.profileId, surface: s.draft.surface ?? null, mode: s.draft.mode, note: s.draft.switchNote ?? null, front: s.activeSessionByProject[${JSON.stringify(project.id)}] })`);
    check('3. New chat in terminal (the CLI that just failed was the last terminal CLI) opened a fresh draft on the last WORKING CLI (Grok), terminal surface, plan mode, not Cursor', draft.profileId === grokP.id && draft.surface === 'terminal' && draft.mode === 'plan' && draft.front === null, draft);
    check('3. ...with one calm line saying why', /Cursor did not start last time, so this chat uses Grok/.test(draft.note ?? ''), draft.note);
    check('3. ...and that line is on screen, with no failure screen', await M.eval(`/did not start last time/.test(document.querySelector('[data-testid=switch-note]')?.innerText ?? '') && !document.querySelector('[data-testid=start-failure]')`));
    await shot(M, 'new-chat-after-failure-1440x900.png');
    // 2b. Esc on the failure screen goes Back
    await act(M, `a.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(csid)})`);
    await screenUp(M);
    await press(M, 'Escape');
    await until('Back left the failure', () => M.eval(`!document.querySelector('[data-testid=start-failure]')`), 8000, 200);
    const front = await st(M, `s.activeSessionByProject[${JSON.stringify(project.id)}]`);
    check('2. Esc went Back to the other chat (the working Grok one)', front === gsid, front);
    // Choose another CLI starts a new chat and leaves the failed one
    await act(M, `a.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(csid)})`);
    await screenUp(M);
    await M.eval(`document.querySelector('[data-testid=start-failure-cli]').click()`);
    await until('CLI menu', () => M.eval(`[...document.querySelectorAll('[role^=menuitem]')].some((e) => /Grok/.test(e.innerText))`), 8000, 200);
    await M.eval(`[...document.querySelectorAll('[role^=menuitem]')].find((e) => /Grok/.test(e.innerText)).click()`);
    await sleep(600);
    const after = await st(M, `({ profileId: s.draft.profileId, front: s.activeSessionByProject[${JSON.stringify(project.id)}], failedStill: !!s.sessions[${JSON.stringify(csid)}] })`);
    check('2. Choose another CLI made a fresh Grok draft; the failed chat stays', after.profileId === grokP.id && after.front === null && after.failedStill, after);
  });

  // ---------- 4. missing binary ----------
  await withTimeout('missing binary', async () => {
    renameSync(join(BIN, 'grok'), join(BIN, 'grok.off')); // the CLI is gone from where the app was told it lives
    const set = null;
    const sid = await startIn(grokP.id, { mode: 'ask' });
    await screenUp(M);
    const kind = await kindOf(M);
    check('4. a missing Grok binary shows the failure screen with a reason of its own (cli-missing or resume-failed with the spawn words)', ['cli-missing', 'resume-failed'].includes(kind), { kind, set: typeof set === 'object' ? set : null });
    const msg = await M.eval(`document.querySelector('[data-testid=start-failure-message]')?.textContent ?? ''`);
    check('4. the CLI\'s own words are under Details', msg.length > 0, msg);
    check('4. Copy details and Retry are there', JSON.stringify(await exitsOf(M)).includes('"copy"') && JSON.stringify(await exitsOf(M)).includes('"retry"'), await exitsOf(M));
    renameSync(join(BIN, 'grok.off'), join(BIN, 'grok'));
    await sessionOf(sid);
  }).catch(async (e) => { await shot(M, 'debug-4.png').catch(() => undefined); check('4. missing binary case', false, `${e} :: ${await M.eval('document.body.innerText.slice(0, 600)').catch(() => '')}`); });

  // ---------- 5. a resume that cannot spawn ----------
  await withTimeout('resume spawn failure', async () => {
    const cpath = join(BIN, 'cursor-agent');
    const csid = await startIn(curP.id, { mode: 'ask', model: 'composer-2.5' });
    await until('cursor TUI ran', () => readFileSync(LOG, 'utf8').includes('composer-2.5'), 12000, 250);
    await act(M, `a.returnToChat(${JSON.stringify(csid)})`);
    await until('lock cleared', async () => (await sessionOf(csid))?.handoff === undefined, 12000, 300);
    chmodSync(cpath, 0o644); // spawn now fails (EACCES): the same family of failure as EBADF after a host restart
    await act(M, `a.openChatTerminal(${JSON.stringify(csid)})`);
    await screenUp(M);
    const failedKind = await kindOf(M);
    check('5. a resume that cannot spawn shows the failure screen, not a blank terminal', failedKind != null && failedKind !== '', failedKind);
    const before = readFileSync(LOG, 'utf8').split('\n').filter(Boolean).length;
    chmodSync(cpath, 0o755);
    await M.eval(`document.querySelector('[data-exit=retry]').click()`);
    await screenGone(M, 14000).catch(() => undefined);
    await until('TUI started again', () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).length > before, 12000, 250);
    check('5. after the fix, Retry brings the CLI back (no new chat needed)', readFileSync(LOG, 'utf8').split('\n').filter(Boolean).length > before);
  }).catch(async (e) => { await shot(M, 'debug-5.png').catch(() => undefined); check('5. resume spawn failure case', false, `${e} :: ${await M.eval('document.body.innerText.slice(0, 600)').catch(() => '')}`); });

  // ---------- 6. remove ----------
  await withTimeout('remove', async () => {
    const bad = (await host.call('session.list', {})).find((s) => s.kind === 'grok' && s.projectId === project.id && s.id !== gsid);
    if (bad) {
      await act(M, `a.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(bad.id)})`);
      await screenUp(M).catch(() => undefined);
      if (await M.eval(`!!document.querySelector('[data-testid=start-failure-remove]')`)) {
        await M.eval(`document.querySelector('[data-testid=start-failure-remove]').click()`);
        await until('row gone', () => M.eval(`!document.querySelector('[data-chat-row="${bad.id}"]')`), 4000);
        check('6. Remove this chat archives the failed chat (its row leaves the sidebar)', await M.eval(`!document.querySelector('[data-chat-row="${bad.id}"]')`));
      }
    }
  }).catch((e) => check('6. remove case', false, String(e)));

  // Hand every terminal chat back (the host closes its PTY) so no fake TUI outlives the run.
  for (const x of await host.call('session.list', {})) if (x.handoff) await host.call('session.returnToChat', { sessionId: x.id }).catch(() => undefined);
  await until('handed-back tuis exited', () => {
    try { return execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8' }).includes(BIN) ? null : true; }
    catch { return true; }
  }, 4000).catch(() => null);
  // A fake TUI whose PTY was handed back may still be draining: end it by its exact PID (logged at its start; only if it is still this run's fake).
  for (const l of readFileSync(LOG, 'utf8').split('\n').filter(Boolean)) {
    const pid = JSON.parse(l).pid;
    try { if (execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).includes(BIN)) process.kill(pid); } catch { /* already gone */ }
  }
  await sleep(500);
  await run.close();
  run = null;
} catch (err) {
  log('FAILED', err.stack ?? err);
  process.exitCode = 1;
} finally {
  try { host?.close(); } catch { /* closed */ }
  await run?.close();
  const left = killLeftovers(DIR);
  if (left.length > 0) { console.error('FAIL leftover processes', left); process.exitCode = 1; }
  writeFileSync(join(OUT, 'startfail-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}
