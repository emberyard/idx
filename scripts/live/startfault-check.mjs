#!/usr/bin/env node
// Start faults (IDX-551, IDX-713): live, hidden, scratch IDX Dev with the REAL Grok, Claude, Gemini and Cursor drivers on FAKE CLIs
// (scripts/live/fake-grok.mjs, fake-claude-sdk.mjs, fake-gemini-acp.mjs, fake-cursor-acp.mjs, with fault modes). Nothing contacts xAI or Anthropic, signs in, or touches a real CLI.
//   pnpm build && scripts/live/live-lock.sh startfault pnpm live:startfault [outDir]
// For each CLI and each fault (hang, garbage, exit 0 with no output) it proves, with output, that a chat's first send ends in the
// failed-start screen (not "session.create timed out", not "Query closed before response received") with:
//   the plain reason in the CLI's name, the CLI's last lines visible, the exits Retry / Choose another CLI / Copy details (Switch to Terminal where offered),
//   the CLI process stopped (a hung CLI is not left running), the time to the screen well under the 30 s RPC wait,
// then that Retry with the fault removed starts the chat. Screenshots of each screen go to outDir.
// IDX-713: the first send tries the start ONCE (the screen comes after one no-output wait, not two), and Retry clicked at once, with the fault still on,
// tries again (it is never swallowed by an attempt already running).
// STARTFAULT_ONLY="Gemini hang" runs one case.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, clickProjectNewChat, hostRpc, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-startfault-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-startfault-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const NO_OUTPUT_MS = 5000; // a loaded Mac can take seconds just to start node: keep this clear of a normal fake's start

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}');
const fake = (src, dest) => { writeFileSync(join(BIN, dest), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, dest), 0o755); };
fake('fake-grok.mjs', 'grok');
fake('fake-claude-sdk.mjs', 'claude');
fake('fake-gemini-acp.mjs', 'gemini');
fake('fake-cursor-acp.mjs', 'cursor-agent');
const GROK_LOG = join(DIR, 'grok.jsonl'); const CLAUDE_LOG = join(DIR, 'claude.jsonl');
const GROK_MODE = join(DIR, 'grok-mode'); const CLAUDE_MODE = join(DIR, 'claude-mode');
const GEMINI_LOG = join(DIR, 'gemini.jsonl'); const CURSOR_LOG = join(DIR, 'cursor.jsonl');
const GEMINI_MODE = join(DIR, 'gemini-mode'); const CURSOR_MODE = join(DIR, 'cursor-mode');
for (const f of [GROK_LOG, CLAUDE_LOG, GROK_MODE, CLAUDE_MODE, GEMINI_LOG, CURSOR_LOG, GEMINI_MODE, CURSOR_MODE]) writeFileSync(f, '');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_GROK_PATH: join(BIN, 'grok'), IDX_CLAUDE_PATH: join(BIN, 'claude'), GROK_HOME,
  FAKE_GROK_LOG: GROK_LOG, FAKE_GROK_START_FILE: GROK_MODE, FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_CLAUDE_START_FILE: CLAUDE_MODE, FAKE_CLI_MB: '10',
  IDX_GEMINI_PATH: join(BIN, 'gemini'), GEMINI_API_KEY: 'fake-key-never-sent', FAKE_GEMINI_LOG: GEMINI_LOG, FAKE_GEMINI_START_FILE: GEMINI_MODE,
  IDX_CURSOR_PATH: join(BIN, 'cursor-agent'), FAKE_CURSOR_HOME: join(DIR, 'cursor-home'), FAKE_CURSOR_LOG: CURSOR_LOG, FAKE_CURSOR_START_FILE: CURSOR_MODE,
  IDX_START_NO_OUTPUT_MS: String(NO_OUTPUT_MS), IDX_EMPTY_CHAT_IDLE_MS: '60000',
};
const procs = (name) => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter((l) => l.includes(`${BIN}/${name}`) && !l.includes('--version') && !l.includes(' auth ') && !l.includes(' ps '));

async function pick(M, kind, re) {
  return until(`${kind} menu row ${re}`, () => M.eval(`(() => {
    const row = [...document.querySelectorAll('[role^=menuitem], [role=option], [data-switch-account]')].find((e) => new RegExp(${JSON.stringify(re)}).test(e.innerText));
    if (row) { row.click(); return true; }
    const t = document.querySelector('[data-picker=${kind === 'profile' ? 'model' : kind}]');
    if (t && !t.disabled && t.getAttribute('aria-expanded') !== 'true') t.click();
    return false;
  })()`), 8000).then(() => sleep(250));
}
async function sendText(M, text) {
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text });
  await sleep(200);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
}
const shot = async (M, name) => writeFileSync(join(OUT, name), Buffer.from((await M.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
const screen = (M) => M.eval(`(() => { const s = document.querySelector('[data-testid=start-failure]'); if (!s) return null; return { kind: s.dataset.kind, title: document.querySelector('[data-testid=start-failure-title]')?.innerText, reason: document.querySelector('[data-testid=start-failure-reason]')?.innerText, message: document.querySelector('[data-testid=start-failure-message]')?.innerText, open: document.querySelector('[data-testid=start-failure-message]')?.closest('[data-kit=fold]')?.hasAttribute('data-open'), exits: [...document.querySelectorAll('[data-testid=start-failure-exits] [data-exit]')].map((b) => b.dataset.exit), labels: [...document.querySelectorAll('[data-testid=start-failure-exits] button')].map((b) => b.innerText.trim()) }; })()`);

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  await openProject(M, project.id);
  await until('alpha in sidebar', async () => (await clickButton(M, '^Expand alpha$')) || M.eval(`!!document.querySelector('[data-new-chat-in="${project.id}"]')`), 10000);
  await sleep(400);

  const cases = [
    { cli: 'Grok', pickRe: '^Grok', modeFile: GROK_MODE, procName: 'grok', fault: 'hang', kind: 'hung', reason: /^Grok did not answer within 5 seconds, so IDX stopped it\.$/, lines: null },
    { cli: 'Grok', pickRe: '^Grok', modeFile: GROK_MODE, procName: 'grok', fault: 'garbage', kind: 'garbage', reason: /^Grok printed something IDX could not read: "Welcome to Grok Build v9\.9 \(fake\)"$/, lines: /segmentation fault \(core dumped\)/ },
    { cli: 'Grok', pickRe: '^Grok', modeFile: GROK_MODE, procName: 'grok', fault: 'silent', kind: 'silent-exit', reason: /^Grok closed right away without printing anything\.$/, lines: null },
    { cli: 'Claude', pickRe: '^Claude', modeFile: CLAUDE_MODE, procName: 'claude', fault: 'hang', kind: 'hung', reason: /^Claude did not answer within 5 seconds, so IDX stopped it\.$/, lines: null },
    { cli: 'Claude', pickRe: '^Claude', modeFile: CLAUDE_MODE, procName: 'claude', fault: 'garbage', kind: 'garbage', reason: /^Claude printed something IDX could not read: "Claude Code v9\.9 \(fake\) starting\.\.\."$/, lines: /ERROR: cannot read your config/ },
    { cli: 'Claude', pickRe: '^Claude', modeFile: CLAUDE_MODE, procName: 'claude', fault: 'silent', kind: 'silent-exit', reason: /^Claude closed right away without printing anything\.$/, lines: null },
    // IDX-713: Gemini (an ACP pair: parent + child) and Cursor.
    { cli: 'Gemini', provider: 'gemini', logFile: GEMINI_LOG, modeFile: GEMINI_MODE, procName: 'gemini', fault: 'hang', kind: 'hung', reason: /^Gemini did not answer within 5 seconds, so IDX stopped it\.$/, lines: null },
    { cli: 'Gemini', provider: 'gemini', logFile: GEMINI_LOG, modeFile: GEMINI_MODE, procName: 'gemini', fault: 'garbage', kind: 'garbage', reason: /^Gemini printed something IDX could not read: "Welcome to Gemini CLI v9\.9 \(fake\)"$/, lines: /segmentation fault \(core dumped\)/ },
    { cli: 'Gemini', provider: 'gemini', logFile: GEMINI_LOG, modeFile: GEMINI_MODE, procName: 'gemini', fault: 'silent', kind: 'silent-exit', reason: /^Gemini closed right away without printing anything\.$/, lines: null },
    { cli: 'Cursor', provider: 'cursor', logFile: CURSOR_LOG, modeFile: CURSOR_MODE, procName: 'cursor-agent', fault: 'hang', kind: 'hung', reason: /^Cursor did not answer within 5 seconds, so IDX stopped it\.$/, lines: null },
    { cli: 'Cursor', provider: 'cursor', logFile: CURSOR_LOG, modeFile: CURSOR_MODE, procName: 'cursor-agent', fault: 'garbage', kind: 'garbage', reason: /^Cursor printed something IDX could not read: "Welcome to Cursor Agent v9\.9 \(fake\)"$/, lines: /segmentation fault \(core dumped\)/ },
    { cli: 'Cursor', provider: 'cursor', logFile: CURSOR_LOG, modeFile: CURSOR_MODE, procName: 'cursor-agent', fault: 'silent', kind: 'silent-exit', reason: /^Cursor closed right away without printing anything\.$/, lines: null },
  ];
  const profiles = await host.call('profile.list', {});
  const faultCount = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean).filter((l) => JSON.parse(l).event === 'start_fault').length;
  const only = process.env.STARTFAULT_ONLY;
  for (const c of cases.filter((x) => !only || `${x.cli} ${x.fault}` === only)) {
    const tag = `${c.cli} ${c.fault}`;
    try {
      writeFileSync(c.modeFile, c.fault);
      await clickProjectNewChat(M, project.id);
      await until('draft composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-picker=model]')`));
      if (c.provider) {
        const prof = profiles.find((p) => p.provider === c.provider && !String(p.kind ?? '').startsWith('antigravity'));
        if (!prof) throw new Error(`no ${c.provider} account to start with`);
        await M.eval(`window.__idxTest.actions.setDraftProfile(${JSON.stringify(prof.id)})`);
        await until(`${tag} draft account`, () => M.eval(`window.__idxTest.getState().draft.profileId === ${JSON.stringify(prof.id)}`), 5000);
      } else await pick(M, 'profile', c.pickRe);
      const t0 = Date.now();
      await sendText(M, `hello ${tag}`);
      const s = await until(`${tag}: failure screen`, () => screen(M), 28000);
      const took = Date.now() - t0;
      check(`${tag}: the failed-start screen shows (kind ${c.kind}), not a raw timeout`, s.kind === c.kind && !/timed out|Query closed/i.test(`${s.reason} ${s.message}`), s);
      check(`${tag}: the reason is one plain sentence in the CLI's name`, c.reason.test(s.reason ?? ''), s.reason);
      if (c.lines) check(`${tag}: the CLI's last lines are open on the screen`, c.lines.test(s.message ?? '') && s.open === true, { message: s.message, open: s.open });
      check(`${tag}: exits are Retry, Choose another CLI, Back, Copy details (Switch where offered)`, ['retry', 'cli', 'copy'].every((e) => s.exits.includes(e)) && s.exits[0] === 'retry', s.exits);
      check(`${tag}: the screen came well before the 30 s RPC wait (${took} ms)`, took < 25000, took);
      // IDX-713: one start attempt, so the hung screen comes after ONE no-output wait (it was two: create, then the send itself).
      if (c.fault === 'hang') check(`${tag}: one wait, not two (${took} ms, one wait = ${NO_OUTPUT_MS} ms)`, took < 2 * NO_OUTPUT_MS - 500, took);
      const tGone = Date.now();
      const left = await until(`${tag}: processes gone`, async () => (procs(c.procName).length === 0 ? [] : null), 45000, 500).then(() => [], () => procs(c.procName));
      check(`${tag}: no ${c.procName} process is left running (the failed start's CLI was stopped; the model-list probe ends on its own wait)`, left.length === 0, { left, waitedMs: Date.now() - tGone });
      await shot(M, `startfault-${c.cli.toLowerCase()}-${c.fault}-1440x900.png`);
      // IDX-713: Retry clicked at once, fault still on, starts the CLI again (never swallowed by an attempt already running).
      if (c.logFile || c.fault === 'hang') {
        const logFile = c.logFile ?? (c.procName === 'grok' ? GROK_LOG : CLAUDE_LOG);
        const before = faultCount(logFile);
        await M.eval(`document.querySelector('[data-testid=start-failure-exits] [data-exit=retry]').click()`);
        const again = await until(`${tag}: Retry tried the CLI again`, async () => (faultCount(logFile) > before ? true : null), 12000).then(() => true, () => false);
        check(`${tag}: Retry with the fault still on starts the CLI again`, again, { before, after: faultCount(logFile) });
        await until(`${tag}: screen back after the second try`, () => screen(M), 28000).catch(() => null);
      }
      // Retry with the fault gone starts the chat
      writeFileSync(c.modeFile, '');
      const tRetry = Date.now() - t0;
      await M.eval(`document.querySelector('[data-testid=start-failure-exits] [data-exit=retry]').click()`);
      const gone = await until(`${tag}: screen gone after Retry`, () => M.eval(`!document.querySelector('[data-testid=start-failure]')`), 25000).then(() => true, () => false);
      const logOf = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).slice(-8).map((e) => `${e.t - t0}ms ${e.event}${e.mode ? ':' + e.mode : ''} pid${e.pid}`);
      check(`${tag}: Retry with the fault removed brings the chat up`, gone, { tRetry, screen: await screen(M), fakeLog: logOf(c.logFile ?? (c.procName === 'grok' ? GROK_LOG : CLAUDE_LOG)) });
      await host.call('session.list', {}).then(async (ss) => { for (const x of ss.filter((y) => y.status !== 'archived')) await host.call('session.release', { id: x.id }).catch(() => undefined); });
    } catch (err) {
      check(`${tag}: case ran to the end`, false, String(err?.message ?? err));
    }
  }
  check('no native dialog leaked and nothing visible', (await run.screenGuard()).allDialogs.length === 0);
} catch (err) {
  check('the check ran to the end', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  await run?.close().catch(() => {});
  writeFileSync(join(OUT, 'startfault-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}
