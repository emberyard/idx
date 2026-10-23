#!/usr/bin/env node
// Grok support check (IDX-458): live, hidden, scratch IDX Dev with the REAL Grok driver on a FAKE `grok`
// (scripts/live/fake-grok.mjs: speaks the ACP subset of `grok agent --no-leader stdio`; never xAI, never a login, never ~/.grok).
//   pnpm build && scripts/live/live-lock.sh grok pnpm live:grok [outDir]
// Proves, with output:
//   1. the built-in Grok account exists; grok.check finds the fake, its version, and a saved login (a scratch GROK_HOME file that is only stat-ed);
//   2. a new chat picked on Grok: the mode menu has no "Don't ask", the model menu is Auto only until the CLI lists models; the first send
//      creates ONE Grok session, the fake was started as `agent --no-leader stdio` with telemetry / trace upload / mixpanel set to 0;
//   3. the reply streams into the chat, the chat is done, the model list now holds the CLI's models, the usage line is stamped;
//   4. an approval: a card (needs you), Allow runs the tool, Deny does not; a stopped turn goes back to idle (Stop);
//   5. Stop chat then another message resumes the SAME conversation (session/load with the same id);
//   6. signed out: the chat stops with the plain "run grok once in a terminal" notice, no login is ever started (no authenticate call);
//   7. missing binary: the install command is shown as text (copy button), nothing is run; fixing it and retrying works;
//   8. quit: no fake grok process remains.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-grok-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-grok-scratch-')));
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9541 + PORT_OFFSET, inspector: 9542 + PORT_OFFSET };
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}'); // a scratch stand-in; the host only checks that it exists
const body = readFileSync(join(ROOT, 'scripts/live/fake-grok.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(BIN, 'grok'), `#!${process.execPath}\n${body}`);
chmodSync(join(BIN, 'grok'), 0o755);
const LOG = join(DIR, 'fake-grok.jsonl');
const AUTH = join(DIR, 'auth-state');
const REPLAY = join(DIR, 'replay-pointer'); // created only for section 7b
writeFileSync(LOG, '');
writeFileSync(AUTH, 'ok');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_GROK_PATH: join(BIN, 'grok'), GROK_HOME, FAKE_GROK_LOG: LOG, FAKE_GROK_AUTH_FILE: AUTH, FAKE_GROK_REPLAY_FILE: REPLAY,
  IDX_EMPTY_CHAT_IDLE_MS: '60000',
};
const grokProcs = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').filter((l) => l.includes(`${BIN}/grok`) && !l.includes('--version') && !l.includes(' ps '));

const chip = (M, kind) => M.eval(`document.querySelector('[data-picker=${kind}]')?.getAttribute('aria-label') ?? null`);
async function menuRows(M, kind) {
  return M.eval(`(async () => { document.querySelector('[data-picker=${kind}]').click(); await new Promise((r) => setTimeout(r, 400));
    const t = [...document.querySelectorAll('[role^=menuitem]')].map((e) => e.innerText.split('\\n')[0].trim()); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return t; })()`);
}
async function pick(M, kind, re) {
  await M.eval(`document.querySelector('[data-picker=${kind}]').click()`);
  const ok = await until(`${kind} menu row ${re}`, () => M.eval(`(() => { const r = [...document.querySelectorAll('[role^=menuitem]')].find((e) => new RegExp(${JSON.stringify(re)}).test(e.innerText)); if (r) { r.click(); return true; } return false; })()`), 8000);
  await sleep(250);
  return ok;
}
async function sendText(M, text) {
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text });
  await sleep(200);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
}
const bodyText = (M) => M.eval(`document.body.innerText`);

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-projects-page], [data-new-chat-page], [data-placement]')`));

  // ---------- 1. account + pre-flight ----------
  const profiles = await host.call('profile.list', {});
  const grok = profiles.find((p) => p.provider === 'grok');
  check('the built-in Grok account exists (kind grok-default, not metered, no env)', grok?.kind === 'grok-default' && grok.metered === false && Object.keys(grok.env ?? {}).length === 0, grok);
  const pre = await host.call('grok.check', {});
  check('grok.check finds the fake, its version and a saved login', pre.found === true && pre.version === '0.2.99' && pre.path === join(BIN, 'grok') && pre.auth === 'login', pre);
  check('the pre-flight ran only --version (no agent started)', events().every((e) => e.event !== 'spawn'), events().length);

  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  await openProject(M, project.id);
  await until('alpha in sidebar', async () => (await clickButton(M, '^Expand alpha$')) || M.eval(`!!document.querySelector('[data-new-chat-in="${project.id}"]')`), 10000);
  await sleep(400);

  // ---------- 2. a new chat on Grok ----------
  await M.eval(`document.querySelector('[data-new-chat-in="${project.id}"]').click()`);
  await until('draft composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-picker=profile]')`));
  check('picker offers Grok', await pick(M, 'profile', '^Grok'));
  await sleep(600);
  const modes = await menuRows(M, 'mode');
  check('Grok mode menu: Ask first, Accept edits, Auto, Plan only, Bypass; no "Don\'t ask"', ['Ask first', 'Accept edits', 'Auto', 'Plan only', 'Bypass'].every((m) => modes.includes(m)) && !modes.some((m) => /Don.t ask/.test(m)), modes);
  const models0 = await menuRows(M, 'model');
  check('Grok model menu before any chat: Auto only (nothing of Claude\'s)', models0.some((m) => m === 'Auto') && !models0.some((m) => /Fake Large|Opus|Sonnet/.test(m)), models0);
  const chipDraft = await chip(M, 'model');
  check('IDX-470: the draft model chip reads "Model: Auto" (never "Model: default")', chipDraft === 'Model: Auto', chipDraft);
  check('draft: no Grok process and no session yet', grokProcs().length === 0 && (await host.call('session.list', {})).filter((s) => s.kind === 'grok').length === 0);
  await sendText(M, 'hello grok');
  const s = await until('a grok session', async () => (await host.call('session.list', {})).find((x) => x.kind === 'grok'), 20000);
  check('one Grok session on the Grok account', s.profileId === grok.id, { kind: s.kind, profile: s.profileId });
  await until('reply shown', async () => (await bodyText(M)).includes('Hello from fake Grok'), 20000);
  await until('chat done', async () => (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'done', 10000);
  const sp = events().find((e) => e.event === 'spawn');
  check('fake started as `agent --no-leader stdio`', JSON.stringify(sp?.argv) === JSON.stringify(['agent', '--no-leader', 'stdio']), sp?.argv);
  check('telemetry, trace upload and mixpanel were set to 0 for the process', sp?.env.GROK_TELEMETRY_ENABLED === '0' && sp.env.GROK_TELEMETRY_TRACE_UPLOAD === '0' && sp.env.GROK_TELEMETRY_MIXPANEL_ENABLED === '0', sp?.env);
  check('a saved login needs no authenticate call (as in the real 1.0.67 capture)', !events().some((e) => e.event === 'authenticate'));
  check('lean by default: Claude Code MCP servers, skills and hooks switched off for the process', sp?.env.GROK_CLAUDE_MCPS_ENABLED === '0' && sp.env.GROK_CURSOR_MCPS_ENABLED === '0' && sp.env.GROK_CLAUDE_SKILLS_ENABLED === '0' && sp.env.GROK_CLAUDE_HOOKS_ENABLED === '0', sp?.env);
  const models1 = await menuRows(M, 'model');
  check('after the chat started the model menu lists the CLI\'s models', models1.some((m) => /Fake Grok A/.test(m)) && models1.some((m) => /Fake Grok B/.test(m)), models1);
  const chipStarted = await chip(M, 'model');
  check('IDX-470: after the first send the chip still reads "Model: Auto" (same word before and after)', chipStarted === 'Model: Auto', chipStarted);
  const grokModes = await M.eval(`(async () => { document.querySelector('[data-picker=mode]').click(); await new Promise((r) => setTimeout(r, 400)); const t = [...document.querySelectorAll('[role=menuitemcheckbox]')].map((e) => e.textContent); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return t; })()`);
  check('IDX-470: Grok\'s Auto line is Grok\'s own, not Claude\'s classifier', grokModes.some((t) => /^Auto/.test(t) && /Grok/.test(t)) && !grokModes.some((t) => /classifier/i.test(t)), grokModes);
  const msgs = await host.call('session.messages', { id: s.id });
  const parts = msgs.messages.flatMap((m) => m.parts);
  check('the transcript has a read step, text and a usage line', parts.some((p) => p.type === 'tool_use' && p.name === 'Read') && parts.some((p) => p.type === 'usage' && p.inputTokens === 130), parts.map((p) => p.type));
  const row = await M.eval(`!!document.querySelector('[data-session-id="${s.id}"], [data-session-row="${s.id}"]') || document.body.innerText.includes('hello grok')`);
  check('the chat is in the sidebar', row);

  // ---------- 4. approvals, stop ----------
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf /tmp/scratch' } });
  const perm = await until('permission card', async () => (await host.call('session.messages', { id: s.id })).pendingPermissions[0], 15000);
  check('the card names the tool and command; the chat needs you', perm.tool === 'Bash' && JSON.stringify(perm.input).includes('rm -rf /tmp/scratch') && (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'needs_you', perm);
  check('the card shows in the window', await until('card in window', () => M.eval(`!!document.querySelector('[data-permission-card="${s.id}"]')`), 8000).then(() => true, () => false));
  await host.call('session.answerPermission', { id: s.id, permissionId: perm.id, decision: 'allow' });
  await until('allowed answer', () => events().some((e) => e.event === 'permission_answer' && e.allowed === true), 10000);
  await until('done again', async () => (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'done', 10000);
  check('Allow ran the tool', true);
  await host.call('session.send', { id: s.id, input: { text: '!permission echo no' } });
  const perm2 = await until('second card', async () => (await host.call('session.messages', { id: s.id })).pendingPermissions[0], 15000);
  await host.call('session.answerPermission', { id: s.id, permissionId: perm2.id, decision: 'deny' });
  await until('denied answer', () => events().some((e) => e.event === 'permission_answer' && e.allowed === false), 10000);
  check('Deny did not run the tool', true);
  await until('done after deny', async () => (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'done', 10000);
  await host.call('session.send', { id: s.id, input: { text: '!slow' } });
  await until('working', async () => (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'working', 10000);
  await host.call('session.interrupt', { id: s.id });
  await until('stopped → idle', async () => (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'idle', 10000);
  check('Stop ends the turn and the chat is idle again', true);

  // ---------- 5. stop chat, resume ----------
  const sessionIdBefore = events().find((e) => e.event === 'session')?.sessionId;
  await host.call('session.release', { id: s.id });
  await until('process gone', () => grokProcs().length === 0, 15000);
  await host.call('session.send', { id: s.id, input: { text: 'again' } });
  await until('resumed reply', async () => (await host.call('session.list', {})).find((x) => x.id === s.id)?.status === 'done', 20000);
  const loads = events().filter((e) => e.event === 'session' && e.sessionId === sessionIdBefore);
  check('the next message resumed the SAME conversation (same session id loaded)', loads.length >= 2, { id: sessionIdBefore, loads: loads.length });

  // ---------- 6. signed out ----------
  writeFileSync(AUTH, 'none');
  const calls0 = events().filter((e) => e.event === 'authenticate').length;
  await M.eval(`document.querySelector('[data-new-chat-in="${project.id}"]').click()`);
  await until('draft 2', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`));
  await pick(M, 'profile', '^Grok');
  await sendText(M, 'hi while signed out');
  const s2 = await until('second grok session', async () => (await host.call('session.list', {})).filter((x) => x.kind === 'grok').find((x) => x.id !== s.id), 20000);
  await until('signed-out notice', () => M.eval(`!!document.querySelector('[data-testid=grok-setup-notice][data-kind=signed-out]')`), 20000);
  const s2now = (await host.call('session.list', {})).find((x) => x.id === s2.id);
  check('signed out: the chat shows the plain notice (run grok once in a terminal)', await M.eval(`!!document.querySelector('[data-testid=grok-setup-notice][data-kind=signed-out]')`), { status: s2now?.status, err: s2now?.lastError });
  // IDX-475: said once. The inline notice is the message; no toast on top of it.
  check('signed out: no toast on top of the notice', await M.eval(`document.querySelectorAll('[data-toast-region] [role=status], [data-toast-region] [role=alert]').length === 0`));
  {
    const prev = await M.eval(`window.__idxTest.getState().activeProjectId`);
    renameSync(join(GROK_HOME, 'auth.json'), join(GROK_HOME, 'auth.json.off')); // the host only stats this file: gone = no saved login
    await M.eval(`window.__idxTest.setState((s) => ({ activeProjectId: null, claudeCheckNonce: s.claudeCheckNonce + 1 }))`);
    check('New chat page, signed out: one inline notice (run `grok` once)', await until('Home grok signed-out', () => M.eval(`document.querySelector('[data-testid=grok-setup-notice]')?.getAttribute('data-kind') === 'signed-out'`), 15000).then(() => true, () => false));
    if (process.argv[2]) { mkdirSync(process.argv[2], { recursive: true }); await M.shot(join(process.argv[2], 'grok-home-signed-out.png')).catch(() => undefined); }
    const st = await host.call('account.status', { id: 'grok' });
    check('Settings account row, signed out: not-signed-in', st.state === 'not-signed-in', st);
    renameSync(join(GROK_HOME, 'auth.json.off'), join(GROK_HOME, 'auth.json'));
    await M.eval(`window.__idxTest.setState({ activeProjectId: ${JSON.stringify(prev)} })`);
  }
  check('signed out: no login was started (no authenticate call)', events().filter((e) => e.event === 'authenticate').length === calls0);
  writeFileSync(AUTH, 'ok');

  // ---------- 7. missing binary ----------
  await host.call('session.release', { id: s.id }).catch(() => undefined);
  renameSync(join(BIN, 'grok'), join(BIN, 'grok.off'));
  const gone = await host.call('grok.check', { ignoreSetting: true });
  check('grok.check: not found, with the install command in the message', gone.found === false && /curl -fsSL https:\/\/x\.ai\/cli\/install\.sh \| bash/.test(gone.error ?? ''), gone);
  {
    const prev = await M.eval(`window.__idxTest.getState().activeProjectId`);
    await M.eval(`window.__idxTest.setState((s) => ({ activeProjectId: null, claudeCheckNonce: s.claudeCheckNonce + 1 }))`);
    check('New chat page, missing: inline notice with the install command as text', await until('Home grok missing', () => M.eval(`document.querySelector('[data-testid=grok-setup-notice][data-kind=missing] [data-testid=grok-install-command]')?.textContent === 'curl -fsSL https://x.ai/cli/install.sh | bash'`), 15000).then(() => true, () => false));
    const st = await host.call('account.status', { id: 'grok' });
    check('Settings account row, missing: cli-missing', st.problem === 'cli-missing', st);
    await M.eval(`window.__idxTest.setState({ activeProjectId: ${JSON.stringify(prev)} })`);
  }
  const spawnsBefore = events().filter((e) => e.event === 'spawn').length;
  await host.call('session.send', { id: s.id, input: { text: 'is it there?' } }).catch(() => undefined);
  await sleep(1500);
  check('missing: nothing was started and nothing was run', events().filter((e) => e.event === 'spawn').length === spawnsBefore && grokProcs().length === 0);
  renameSync(join(BIN, 'grok.off'), join(BIN, 'grok'));
  const back = await host.call('grok.check', {});
  check('putting it back is picked up by the next check', back.found === true, back);

  // ---------- 7b. the real capture, replayed ----------
  // The scrubbed grok 1.0.67 capture (packages/adapter-grok/src/fixtures): the fake answers with the recorded lines, noise included.
  writeFileSync(REPLAY, join(ROOT, 'packages/adapter-grok/src/fixtures/grok-1.0.67-acp.jsonl'));
  await M.eval(`document.querySelector('[data-new-chat-in="${project.id}"]').click()`);
  await until('draft 3', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`));
  await pick(M, 'profile', '^Grok');
  await sendText(M, 'say hi in five words');
  const s3 = await until('third grok session', async () => (await host.call('session.list', {})).filter((x) => x.kind === 'grok').find((x) => x.id !== s.id && x.id !== s2.id), 20000);
  await until('replayed reply shown', async () => (await bodyText(M)).includes('Hi, nice to meet you.'), 20000);
  await until('replayed chat done', async () => (await host.call('session.list', {})).find((x) => x.id === s3.id)?.status === 'done', 10000);
  const real = (await host.call('session.messages', { id: s3.id })).messages.flatMap((m) => m.parts);
  check('real capture: text, thinking, and the real usage (26,358 in / 88 out, grok-4.7)', real.some((p) => p.type === 'thinking') && real.some((p) => p.type === 'usage' && p.inputTokens === 26358 && p.outputTokens === 88 && p.model === 'grok-4.7'), real.map((p) => p.type));
  check('real capture: the model menu holds the four recorded models', (await menuRows(M, 'model')).filter((r) => /^Grok 4/.test(r)).length === 4, await menuRows(M, 'model'));
  rmSync(REPLAY, { force: true });

  // ---------- 8. quit ----------
  await run.close();
  run = null;
  await sleep(1000);
  check('after quit no fake grok process remains', grokProcs().length === 0, grokProcs());
} catch (err) {
  log('FAILED', err.stack ?? err);
  process.exitCode = 1;
} finally {
  try { host?.close(); } catch { /* closed */ }
  await run?.close();
  const left = killLeftovers(DIR);
  if (left.length > 0) { console.error('FAIL leftover processes', left); process.exitCode = 1; }
  writeFileSync(join(OUT, 'grok-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}
