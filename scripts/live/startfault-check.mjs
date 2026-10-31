#!/usr/bin/env node
// Start faults (IDX-551): live, hidden, scratch IDX Dev with the REAL Grok and Claude drivers on FAKE CLIs
// (scripts/live/fake-grok.mjs, fake-claude-sdk.mjs, new fault modes). Nothing contacts xAI or Anthropic, signs in, or touches a real CLI.
//   pnpm build && scripts/live/live-lock.sh startfault pnpm live:startfault [outDir]
// For each CLI and each fault (hang, garbage, exit 0 with no output) it proves, with output, that a chat's first send ends in the
// failed-start screen (not "session.create timed out", not "Query closed before response received") with:
//   the plain reason in the CLI's name, the CLI's last lines visible, the exits Retry / Choose another CLI / Copy details (Switch to Terminal where offered),
//   the CLI process stopped (a hung CLI is not left running), the time to the screen well under the 30 s RPC wait,
// then that Retry with the fault removed starts the chat. Screenshots of each screen go to outDir.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, hostRpc, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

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
const GROK_LOG = join(DIR, 'grok.jsonl'); const CLAUDE_LOG = join(DIR, 'claude.jsonl');
const GROK_MODE = join(DIR, 'grok-mode'); const CLAUDE_MODE = join(DIR, 'claude-mode');
for (const f of [GROK_LOG, CLAUDE_LOG, GROK_MODE, CLAUDE_MODE]) writeFileSync(f, '');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_GROK_PATH: join(BIN, 'grok'), IDX_CLAUDE_PATH: join(BIN, 'claude'), GROK_HOME,
  FAKE_GROK_LOG: GROK_LOG, FAKE_GROK_START_FILE: GROK_MODE, FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_CLAUDE_START_FILE: CLAUDE_MODE, FAKE_CLI_MB: '10',
  IDX_START_NO_OUTPUT_MS: String(NO_OUTPUT_MS), IDX_EMPTY_CHAT_IDLE_MS: '60000',
};
const procs = (name) => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter((l) => l.includes(`${BIN}/${name}`) && !l.includes('--version') && !l.includes(' auth ') && !l.includes(' ps '));

async function pick(M, kind, re) {
  return until(`${kind} menu row ${re}`, () => M.eval(`(() => {
    const row = [...document.querySelectorAll('[role^=menuitem]')].find((e) => new RegExp(${JSON.stringify(re)}).test(e.innerText));
    if (row) { row.click(); return true; }
    const t = document.querySelector('[data-picker=${kind}]');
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
const screen = (M) => M.eval(`(() => { const s = document.querySelector('[data-testid=start-failure]'); if (!s) return null; return { kind: s.dataset.kind, title: document.querySelector('[data-testid=start-failure-title]')?.innerText, reason: document.querySelector('[data-testid=start-failure-reason]')?.innerText, message: document.querySelector('[data-testid=start-failure-message]')?.innerText, open: document.querySelector('[data-testid=start-failure-message]')?.closest('details')?.open, exits: [...document.querySelectorAll('[data-testid=start-failure-exits] [data-exit]')].map((b) => b.dataset.exit), labels: [...document.querySelectorAll('[data-testid=start-failure-exits] button')].map((b) => b.innerText.trim()) }; })()`);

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
  ];
  const only = process.env.STARTFAULT_ONLY;
  for (const c of cases.filter((x) => !only || `${x.cli} ${x.fault}` === only)) {
    const tag = `${c.cli} ${c.fault}`;
    try {
      writeFileSync(c.modeFile, c.fault);
      await M.eval(`document.querySelector('[data-new-chat-in="${project.id}"]').click()`);
      await until('draft composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-picker=profile]')`));
      await pick(M, 'profile', c.pickRe);
      const t0 = Date.now();
      await sendText(M, `hello ${tag}`);
      const s = await until(`${tag}: failure screen`, () => screen(M), 28000);
      const took = Date.now() - t0;
      check(`${tag}: the failed-start screen shows (kind ${c.kind}), not a raw timeout`, s.kind === c.kind && !/timed out|Query closed/i.test(`${s.reason} ${s.message}`), s);
      check(`${tag}: the reason is one plain sentence in the CLI's name`, c.reason.test(s.reason ?? ''), s.reason);
      if (c.lines) check(`${tag}: the CLI's last lines are open on the screen`, c.lines.test(s.message ?? '') && s.open === true, { message: s.message, open: s.open });
      check(`${tag}: exits are Retry, Choose another CLI, Back, Copy details (Switch where offered)`, ['retry', 'cli', 'copy'].every((e) => s.exits.includes(e)) && s.exits[0] === 'retry', s.exits);
      check(`${tag}: the screen came well before the 30 s RPC wait (${took} ms)`, took < 25000, took);
      // The first send tries the start twice (create, then the send itself), so wait for the second attempt to end before judging leftovers.
      await sleep(NO_OUTPUT_MS + 2500);
      const tGone = Date.now();
      const left = await until(`${tag}: processes gone`, async () => (procs(c.procName).length === 0 ? [] : null), 45000, 500).then(() => [], () => procs(c.procName));
      check(`${tag}: no ${c.procName} process is left running (the failed start's CLI was stopped; the model-list probe ends on its own wait)`, left.length === 0, { left, waitedMs: Date.now() - tGone });
      await shot(M, `startfault-${c.cli.toLowerCase()}-${c.fault}-1440x900.png`);
      // Retry with the fault gone starts the chat
      writeFileSync(c.modeFile, '');
      const tRetry = Date.now() - t0;
      await M.eval(`document.querySelector('[data-testid=start-failure-exits] [data-exit=retry]').click()`);
      const gone = await until(`${tag}: screen gone after Retry`, () => M.eval(`!document.querySelector('[data-testid=start-failure]')`), 25000).then(() => true, () => false);
      const logOf = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).slice(-8).map((e) => `${e.t - t0}ms ${e.event}${e.mode ? ':' + e.mode : ''} pid${e.pid}`);
      check(`${tag}: Retry with the fault removed brings the chat up`, gone, { tRetry, screen: await screen(M), fakeLog: logOf(c.procName === 'grok' ? GROK_LOG : CLAUDE_LOG) });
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
