#!/usr/bin/env node
// `!` shell mode check (ticket 357): live, hidden, scratch. Run after `pnpm build`, one live run at a time:
//
//   scripts/live/live-lock.sh shell pnpm live:shell [outDir]
//
// A hidden scratch IDX Dev (scratch data dir and HOME) with the REAL Claude driver on scripts/live/fake-claude-sendnow.mjs (it logs the
// whole text each turn received), real (trusted) key events over CDP, a scratch project. Never the user's data, CLIs, Keychain or screen.
//   1. The mode: a first `!` switches the box (label with the folder, firm ring); the first run asks once, in plain words.
//   2. What runs: the project folder, the login-shell PATH of the host, no Claude session marker in the environment.
//   3. How it ends: echo, a nonzero exit, a long output (cut in the middle, the full text in Details), Stop on `sleep 30`, Ctrl+C.
//   4. The agent: the next message carries the commands inside a system-reminder, once; the chat shows only what was typed.
//   5. Safety: a waiting approval blocks a run; the Settings switch turns the feature off (host refuses too); closing the chat ends a command.
//   6. Relaunch: the rows come back as they were; a command running when the app is killed is stopped, and nothing keeps running.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, rendererFor, results, sleep, until, untilGone, openProject, livePorts } from './lib.mjs';
import { press, pressNamed, typeText } from './dogfood-lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-shell-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-shell-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const turns = () => readFileSync(CLAUDE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === 'turn');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_TOOL_MS: '3000',
  PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
  // Markers a Claude session leaves in the environment of what it starts: the host must scrub them, a `!` command must not see them.
  CLAUDE_CODE_SESSION_ID: 'leaked-session-id', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDECODE: '1',
};
const alive = (needle) => { try { execFileSync('pgrep', ['-f', needle]); return true; } catch { return false; } };

// IDX-368: a plan-usage chip (the longest text it can show) so the toolbar of section 5b is as crowded as a real account's.
mkdirSync(join(DIR, 'data', 'accounts'), { recursive: true });
const NOWS = Date.now();
writeFileSync(join(DIR, 'data', 'accounts', 'account-meta.json'), JSON.stringify({ personal: { usage: { accountId: 'personal', current: 'seven_day', status: 'allowed_warning',
  windows: [{ id: 'five_hour', percent: 12, status: 'allowed', resetsAt: NOWS + 3 * 3600_000 }, { id: 'seven_day', percent: 91, status: 'allowed_warning', resetsAt: NOWS + 2 * 86400_000 }], updatedAt: NOWS - 60_000 } } }));

let run;
let host;
let M;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const open = async () => {
    const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
    M = await rendererFor(PORTS, first.id);
    await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
    return first;
  };
  const first = await open();
  const projPath = join(DIR, 'projects', 'shell-proj');
  mkdirSync(projPath, { recursive: true });
  writeFileSync(join(projPath, 'marker.txt'), 'marker\n');
  const project = await host.call('project.create', { path: projPath });
  await openProject(M, project.id);
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });

  const openChat = async (id) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
    await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`), 10000);
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`);
    await sleep(900);
  };
  const box = `[...document.querySelectorAll('textarea[aria-label=Message]')].find((el) => el.getClientRects().length > 0)`;
  const focus = () => M.eval(`${box}.focus()`);
  const val = () => M.eval(`${box}?.value ?? null`);
  const mode = () => M.eval(`document.querySelector('form[aria-label=Composer]')?.getAttribute('data-mode') ?? null`);
  const typeIn = async (s) => { await focus(); await typeText(M, s); await sleep(120); };
  const enter = async () => { await pressNamed(M, 'Enter'); await sleep(250); };
  const rows = () => M.eval(`[...document.querySelectorAll('[data-shell-run]')].map((r) => { const c = r.querySelector('[data-shell-command]'); const cmd = (c?.getAttribute('title') || c?.getAttribute('aria-description') || c?.textContent || '').trim(); return { status: r.dataset.status, cmd, state: r.querySelector('[data-shell-state]')?.innerText ?? '', text: r.innerText, cut: r.querySelector('[data-shell-cut]')?.innerText ?? '', facts: r.querySelector('[data-shell-facts]')?.innerText ?? '', open: r.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded') ?? null, stop: !!r.querySelector('[data-testid=shell-stop]'), chip: !!r.querySelector('[data-detail-chip]') }; })`);
  const rowOf = async (cmd) => (await rows()).find((r) => r.cmd === cmd);
  /** Types a command in shell mode and runs it; waits until the row has ended (unless `wait` is false). */
  const ran = async (cmd, { wait = true } = {}) => {
    if ((await mode()) !== 'shell') { await typeIn('!'); }
    await typeIn(cmd);
    await enter();
    await until(`row of ${cmd}`, async () => (await rowOf(cmd)) !== undefined, 10000).catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify({ mode: await mode(), value: await val(), cmds: (await rows()).map((r) => r.cmd) })}`); });
    if (wait) await until(`${cmd} ended`, async () => (await rowOf(cmd)).status !== 'running', 20000);
    return rowOf(cmd);
  };

  await openChat(chat.id);
  await focus();

  // ---------- 1. the mode, and the first-use explanation ----------
  await typeIn('!');
  const label = await M.eval(`document.querySelector('[data-shell-label]')?.innerText ?? null`);
  check('1 a ! first switches the box to shell mode: ring mode set, the ! is not in the box, a label says where it runs', (await mode()) === 'shell' && (await val()) === '' && /Shell · runs on this Mac in shell-proj/.test(label ?? ''), { mode: await mode(), value: await val(), label });
  const ring = await M.eval(`getComputedStyle(document.querySelector('form[aria-label=Composer]')).outlineWidth`);
  check('1 shell mode has a firmer border than a normal box (2 hairlines)', parseFloat(ring) >= 2, ring);
  await typeIn('echo hello');
  await enter();
  const card = await M.eval(`document.querySelector('[data-testid=shell-first-use]')?.innerText ?? null`);
  check('1 the first run explains what it does (this Mac, the folder, the agent reads the output next, Settings) and runs nothing yet', /Run commands from the message box\?/.test(card ?? '') && /shell-proj/.test(card) && /next message/.test(card) && /Settings/.test(card) && (await rows()).length === 0, card);
  await M.eval(`[...document.querySelectorAll('[data-testid=shell-first-use] button')].find((b) => /Run it/.test(b.innerText)).click()`);
  const hello = await until('first row', async () => { const r = await rowOf('echo hello'); return r && r.status !== 'running' ? r : null; }, 15000);
  check('1 Run it runs the command: a "You ran" row with the command, its output, Done and the time', /You ran/.test(hello.text) && /\nhello\n|hello/.test(hello.text) && hello.status === 'done' && /Done/.test(hello.state), hello);
  check('1 the explanation is asked once only (a second run goes straight through)', (await M.eval(`!!document.querySelector('[data-testid=shell-first-use]')`)) === false);
  await M.shot(join(OUT, 'shell-first-run.png'));

  // ---------- 2. where and with what it runs ----------
  const pwd = await ran('pwd; ls');
  check('2 it runs in the project folder', pwd.text.includes(projPath) && pwd.text.includes('marker.txt'), pwd.text);
  const hostPath = (await host.call('shellEnv.status', {}))?.path ?? '';
  const pathRow = await ran('echo "PATH=$PATH"');
  const gotPath = (/^PATH=(.*)$/m.exec(pathRow.text.split('\n').slice(2).join('\n'))?.[1] ?? '').split(':');
  const missing = hostPath.split(':').filter(Boolean).filter((d) => !gotPath.includes(d));
  check('2 the PATH is the host\'s login-shell PATH (every directory of it is there)', hostPath !== '' && missing.length === 0, { missing, hostPath });
  const envRow = await ran('env | grep -E "^(CLAUDE|ANTHROPIC_|IDX)" | sort');
  check('2 no Claude session marker leaks into the command (only the persistence flag and IDX\'s own variables)', !/CLAUDECODE|CLAUDE_CODE_SESSION|CLAUDE_CODE_ENTRYPOINT|leaked-session-id|CLAUDE_AGENT_SDK/.test(envRow.text) && /CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1/.test(envRow.text), envRow.text);

  // ---------- 3. how it ends ----------
  const bad = await ran('ls /definitely-not-here-xyz; exit 3');
  check('3 a nonzero exit: Exit 3, failed, open, the error text shown', bad.status === 'failed' && /Exit 3/.test(bad.state) && bad.open === 'true' && /No such file/.test(bad.text), bad);
  const long = await ran('seq 1 30000');
  check('3 a long output: kept at the start and the end with a notice for the middle, and an Open full output chip', /characters from the middle/.test(long.cut) && long.chip, { cut: long.cut, chip: long.chip });
  await M.eval(`document.querySelector('[data-shell-run][data-status=done] [data-detail-chip]') && [...document.querySelectorAll('[data-shell-run]')].find((r) => { const c = r.querySelector('[data-shell-command]'); return (c?.getAttribute('title') || c?.getAttribute('aria-description') || c?.textContent || '').trim() === 'seq 1 30000'; }).querySelector('[data-detail-chip]').click()`);
  const details = await until('details output', () => M.eval(`document.querySelector('[data-testid=output-view]')?.innerText ?? null`), 10000);
  check('3 the full output opens in Details with the command, the first lines and the last line', /seq 1 30000/.test(details) && /\b30000\b/.test(details) && /\b1\b/.test(details), details.slice(0, 200));
  await M.shot(join(OUT, 'shell-details.png'));
  await focus();

  const t0 = Date.now();
  await ran('sleep 30.7', { wait: false });
  const running = await until('running row', async () => { const r = await rowOf('sleep 30.7'); return r?.status === 'running' && r.stop ? r : null; }, 8000);
  check('3 a running command shows a Running state and a Stop button', running.stop && /Running/.test(running.state), running);
  check('3 the process is really running', alive('sleep 30.7'));
  await M.eval(`[...document.querySelectorAll('[data-shell-run]')].find((r) => { const c = r.querySelector('[data-shell-command]'); return (c?.getAttribute('title') || c?.getAttribute('aria-description') || c?.textContent || '').trim() === 'sleep 30.7'; }).querySelector('[data-testid=shell-stop]').click()`);
  const stopped = await until('stopped', async () => { const r = await rowOf('sleep 30.7'); return r?.status === 'stopped' ? r : null; }, 8000);
  await untilGone('sleep 30.7 process', () => alive('sleep 30.7'), 8000);
  check('3 Stop ends it within seconds: the row says Stopped and no process is left', Date.now() - t0 < 15000 && /Stopped/.test(stopped.state) && !alive('sleep 30.7'), { ms: Date.now() - t0, alive: alive('sleep 30.7') });
  await focus();
  await ran('sleep 30.8', { wait: false });
  await until('second running row', async () => (await rowOf('sleep 30.8'))?.status === 'running', 8000);
  await focus();
  await press(M, 'c', { mods: 2 });
  const ctrlc = await until('ctrl+c stop', async () => { const r = await rowOf('sleep 30.8'); return r?.status === 'stopped' ? r : null; }, 8000);
  check('3 Ctrl+C on the empty box stops the running command', !!ctrlc && !alive('sleep 30.8'), ctrlc);

  // ---------- 4. the agent reads it with the next message ----------
  const before = await rows();
  check('4 before a message is sent the finished rows say the agent reads them with the next message', before.filter((r) => r.status !== 'running').every((r) => /next message/.test(r.facts) || r.open === 'false'), before.map((r) => [r.cmd, r.facts]));
  check('4 after a run the box is back in normal mode (it does not stay in shell mode)', (await mode()) === null, await mode());
  await typeIn('!');
  check('4 a new ! enters shell mode again', (await mode()) === 'shell', await mode());
  await pressNamed(M, 'Escape');
  await until('left shell mode', async () => (await mode()) === null ? true : null, 4000);
  check('4 Esc leaves shell mode', (await mode()) === null);
  await typeIn('what did you see?');
  await enter();
  await until('the fake CLI took the turn', () => turns().length >= 1, 20000);
  const sent = turns().at(-1).full;
  check('4 the agent got the commands first, inside a system-reminder, then the typed text', sent.startsWith('<system-reminder>') && sent.includes('$ echo hello') && sent.includes('hello') && sent.includes('$ ls /definitely-not-here-xyz; exit 3\n(exit code 3)') && sent.includes('$ sleep 30.7\n(stopped by the user') && sent.endsWith('</system-reminder>\n\nwhat did you see?'), sent.slice(0, 400));
  check('4 the output of 30000 lines reached the agent cut to its start and end', sent.length < 60000 && /characters left out/.test(sent), sent.length);
  const bubble = await M.eval(`[...document.querySelectorAll('[data-prompt-id]')].map((b) => b.innerText.trim())`);
  // IDX-955: IDX-823 (#721) each message says who wrote it ("You · This window" under it), so compare the typed text only.
  check('4 the chat shows only what was typed, not the commands', /^what did you see\?(\n\nYou · [^\n]*)?$/.test(bubble.at(-1) ?? '') && !bubble.some((t) => /system-reminder|\$ echo/.test(t)), bubble);
  await until('rows say read', async () => (await rows()).filter((r) => r.status !== 'running').every((r) => r.open === 'false' || /agent has read/.test(r.facts)), 8000).catch(() => null);
  const afterSend = await rows();
  check('4 the rows then say the agent has read them', afterSend.filter((r) => r.open === 'true' && r.status !== 'running').every((r) => /agent has read/.test(r.facts)), afterSend.map((r) => [r.cmd, r.facts]));
  await until('turn over', async () => (await host.call('session.list', { projectId: project.id })).find((s) => s.id === chat.id)?.status !== 'working', 20000);
  await typeIn('and again?');
  await enter();
  await until('second turn', () => turns().length >= 2, 20000);
  // IDX-662: the next message may carry IDX's measured figures (their own reminder block), never the commands again.
  const again = turns().at(-1).full;
  check('4 the commands ride along once: the next message is plain', !again.includes('$ echo') && again.replace(/^<system-reminder>\n[^\n]* measured \(its own clock[\s\S]*?<\/system-reminder>\s*/, '') === 'and again?', again.slice(0, 160));
  await until('second turn over', async () => (await host.call('session.list', { projectId: project.id })).find((s) => s.id === chat.id)?.status !== 'working', 20000);

  // ---------- 5. safety ----------
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: chat.id });
  await host.call('session.send', { id: chat.id, input: { text: '!ask run something' } });
  await until('approval waits', async () => (await host.call('session.messages', { id: chat.id })).pendingPermissions.length === 1, 20000);
  const rowsBefore = (await rows()).length;
  await typeIn('!');
  await typeIn('echo should-not-run');
  await enter();
  const blockedToast = await M.eval(`document.body.innerText.includes('An approval is waiting. Answer it first')`);
  const refused = await host.call('session.runShell', { id: chat.id, command: 'echo sneaky' }).then(() => null, (e) => String(e.message));
  check('5 with an approval waiting, nothing runs: the box says so and keeps the text, and the host refuses too', blockedToast && (await rows()).length === rowsBefore && (await val()) === 'echo should-not-run' && /approval is waiting/.test(refused ?? ''), { blockedToast, rows: (await rows()).length, refused });
  const pending = (await host.call('session.messages', { id: chat.id })).pendingPermissions[0];
  await host.call('session.answerPermission', { id: chat.id, permissionId: pending.id, decision: 'deny' });
  await until('turn over after deny', async () => (await host.call('session.list', { projectId: project.id })).find((s) => s.id === chat.id)?.status !== 'working', 20000);
  await M.eval(`(() => { const t = ${box}; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await pressNamed(M, 'Escape');
  await until('left shell mode after the block', async () => (await mode()) === null ? true : null, 4000);

  // closing the chat ends a command that is still running
  await ran('sleep 41.1', { wait: false });
  await until('close-test running', async () => (await rowOf('sleep 41.1'))?.status === 'running', 8000);
  await host.call('session.release', { id: chat.id });
  const closed = await until('closed', async () => { const r = await rowOf('sleep 41.1'); return r?.status === 'stopped' ? r : null; }, 8000);
  await untilGone('sleep 41.1 process', () => alive('sleep 41.1'), 8000);
  check('5 closing the chat stops its running command (the whole process group)', !!closed && !alive('sleep 41.1'), { alive: alive('sleep 41.1') });

  // the Settings switch
  await press(M, ',', { mods: 4, code: 'Comma', vk: 188 });
  await M.eval(`window.__idxTest.actions.openSettings('permissions')`);
  const toggle = await until('settings row', () => M.eval(`!!document.querySelector('input[aria-label="Run commands with ! in the message box"]')`), 8000).catch(() => false);
  if (toggle) await M.eval(`document.querySelector('input[aria-label="Run commands with ! in the message box"]').click()`);
  await sleep(600);
  const off = await host.call('settings.get', {});
  check('5 Settings has the switch and turning it off is saved', toggle && off.shellMode === false, { toggle, off });
  const refusedOff = await host.call('session.runShell', { id: chat.id, command: 'echo nope' }).then(() => null, (e) => String(e.message));
  check('5 with the switch off the host refuses to run, with the reason', /Shell mode is off/.test(refusedOff ?? ''), refusedOff);
  await press(M, 'w', { mods: 4, code: 'KeyW', vk: 87 }); // ⌘W closes Settings
  await sleep(500);
  await openChat(chat.id);
  await focus();
  await typeIn('!');
  check('5 with the switch off a ! is just a character', (await mode()) === null && (await val()) === '!', { mode: await mode(), value: await val() });
  await M.eval(`(() => { const t = ${box}; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await press(M, ',', { mods: 4, code: 'Comma', vk: 188 });
  await M.eval(`window.__idxTest.actions.openSettings('permissions')`);
  await until('settings row again', () => M.eval(`!!document.querySelector('input[aria-label="Run commands with ! in the message box"]')`), 8000);
  await M.eval(`document.querySelector('input[aria-label="Run commands with ! in the message box"]').click()`);
  await until('shell mode saved on', async () => (await host.call('settings.get', {})).shellMode === true, 4000);
  check('5 turning the switch back on is saved and works again from the box', (await host.call('settings.get', {})).shellMode === true);
  await press(M, 'w', { mods: 4, code: 'KeyW', vk: 87 });
  await sleep(500);
  await openChat(chat.id);
  await until('box back', () => M.eval(`!!${box}`), 8000);
  await focus();
  await typeIn('!');
  check('5 ...a ! enters shell mode again', (await mode()) === 'shell', { mode: await mode(), value: await val(), page: await M.eval(`document.body.innerText.slice(0, 160)`) });
  await pressNamed(M, 'Escape'); await sleep(150);

  // ---------- 6. relaunch ----------
  await ran('echo persist-me; exit 4');
  await ran('sleep 40.3', { wait: false });
  await until('crash-test running', async () => (await rowOf('sleep 40.3'))?.status === 'running', 8000);
  const snapshot = (await rows()).map((r) => ({ cmd: r.cmd, status: r.status, state: r.state })).filter((r) => r.cmd !== 'sleep 40.3');
  check('6 a command is running when the app is killed', alive('sleep 40.3'));
  const hostPid = JSON.parse(readFileSync(join(DIR, 'data', 'host.json'), 'utf8')).pid;
  try { host.close(); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ } // the host dies hard with the app (a crash, a power cut): nothing cleans up
  await until('killed app exited', () => (run.app.exitCode !== null || run.app.signalCode !== null) ? true : null, 4000).catch(() => null);
  run.dropAfterCrash();
  killLeftovers(DIR);
  run = await launch(DIR, PORTS, ENV);
  await until('a new host (the lockfile names another process)', () => { try { return JSON.parse(readFileSync(join(DIR, 'data', 'host.json'), 'utf8')).pid !== hostPid; } catch { return false; } }, 30000);
  host = await hostRpc(DIR);
  await until('host ready again', () => host.call('host.ping', {}).then(() => true), 20000);
  await open();
  await openChat(chat.id);
  await until('rows after relaunch', async () => (await rows()).length >= snapshot.length, 10000);
  const back = (await rows()).filter((r) => r.cmd !== 'sleep 40.3').map((r) => ({ cmd: r.cmd, status: r.status, state: r.state }));
  check('6 after a relaunch every finished row is back as it was (command, state, exit code)', JSON.stringify(back) === JSON.stringify(snapshot), { back, snapshot });
  const persisted = await rowOf('echo persist-me; exit 4');
  check('6 the output survived too', /persist-me/.test(persisted?.text ?? '') && /Exit 4/.test(persisted?.state ?? ''), persisted);
  const crashed = await until('stale row', async () => { const r = await rowOf('sleep 40.3'); return r?.status === 'stopped' ? r : null; }, 10000).catch(async () => { console.log('rows after relaunch', JSON.stringify((await rows()).map((r) => [r.cmd, r.status]))); return null; });
  await untilGone('killed sleep', () => alive('sleep 40.3'), 8000);
  check('6 the command that was running when the app was killed is Stopped after the relaunch, and nothing keeps running', !!crashed && !alive('sleep 40.3'), { crashed: crashed?.state, alive: alive('sleep 40.3') });
  await focus();
  await pressNamed(M, 'ArrowUp');
  await until('history recalled', async () => (await mode()) === 'shell' && (await val()) !== '' ? true : null, 4000);
  check('6 Up brings back the last command in shell mode (the history includes !commands)', (await mode()) === 'shell' && (await val()) !== '', { mode: await mode(), value: await val() });
  await M.shot(join(OUT, 'shell-final.png'));

  // ---------- 5b. the toolbar of the shell box at every width (IDX-368): the hint never sits on the account chip or the buttons ----------
  const toolbarBoxes = () => M.eval(`(() => {
    const tb = document.querySelector('form[aria-label=Composer] [role=group][aria-label="Message options"]');
    if (!tb) return null;
    const r = (el, name) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? { name, l: b.left, r: b.right, t: b.top, b: b.bottom } : null; };
    const parts = [
      ...[...tb.querySelectorAll('[data-pickers] > *')].map((el, i) => r(el, 'picker' + i + ':' + (el.getAttribute('data-picker') ?? ''))),
      ...[...tb.querySelectorAll('[data-actions] > *')].map((el, i) => r(el, 'action' + i + ':' + (el.getAttribute('aria-label') ?? el.tagName))),
      ...[...tb.querySelectorAll('[data-shell-hint]')].map((el) => r(el, 'hint')),
    ].filter(Boolean);
    const box = tb.getBoundingClientRect();
    return { toolbar: { l: box.left, r: box.right }, parts, hint: !!tb.querySelector('[data-shell-hint]') };
  })()`);
  await host.call('account.update', { id: 'personal', label: 'Rahul Soni personal Max account' }).catch(() => undefined);
  for (const w of ['full', 'auto']) {
  await M.eval(`window.__idxTest.prefs.getState().update({ chatWidth: ${JSON.stringify(w)} })`); await sleep(300);
  await typeIn('!');
  for (const width of [480, 600, 760, 855, 1000, 1440, 2560]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${width},height:900})`);
    await sleep(700);
    const tb = await toolbarBoxes();
    const hits = [];
    for (let i = 0; i < (tb?.parts.length ?? 0); i++) for (let j = i + 1; j < tb.parts.length; j++) {
      const a = tb.parts[i]; const b = tb.parts[j];
      if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) hits.push(`${a.name} x ${b.name}`);
    }
    const outside = (tb?.parts ?? []).filter((p) => p.r > tb.toolbar.r + 1 || p.l < tb.toolbar.l - 1).map((p) => p.name);
    check(`5b ${w} width, shell toolbar at ${width} px window (toolbar ${Math.round((tb?.toolbar.r ?? 0) - (tb?.toolbar.l ?? 0))} px): nothing overlaps, nothing past the box (hint ${tb?.hint ? 'shown' : 'hidden'}; chip ${tb?.parts.some((p) => p.name.startsWith('action') && p.r - p.l > 60) ? 'yes' : 'no'})`, !!tb && hits.length === 0 && outside.length === 0, { hits, outside, parts: tb?.parts });
    if (width === 855 || width === 600) await M.shot(join(OUT, `shell-toolbar-${w}-${width}.png`));
  }
  await pressNamed(M, 'Escape'); await sleep(150);
  }

  const leaked = await run.screenGuard();
  check('nothing reached the real screen', leaked.dialogs.length + leaked.visible.length === 0, leaked);
} catch (err) {
  console.error('FAILED', err);
  process.exitCode = 1;
} finally {
  if (run) await run.close().catch(() => {});
  // After the app is closed: anything of the scratch run still alive is a leak (it is killed, and the run fails).
  const left = killLeftovers(DIR);
  check('no process of the scratch run is left behind after closing the app', left.length === 0, left.map((l) => l.command.slice(0, 80)));
  const bad = list.filter((r) => !r.ok);
  console.log(`${list.length - bad.length}/${list.length} checks passed`);
  if (bad.length) { console.log(JSON.stringify(bad, null, 1)); process.exitCode = 1; }
}
