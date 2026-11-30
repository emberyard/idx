#!/usr/bin/env node
// Chat working-state audit (IDX-391): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs (`!rahul`), CDP only.
//
//   pnpm build && node --no-warnings scripts/live/chat-working-audit.mjs <outDir> [label]
//
// Replays the shape of Rahul's v0.1.33 chat ("I have few videos in here..."): a thinking note, a long multi-command Bash that fails (exit 1,
// 28 lines), a call that never ran, two background jobs (an upload that reports progress and an encode that does not), then a foreground
// wait. It samples the working state and the settled state, records plain facts (what the live line, the step headers and the header chips
// say) and captures 5120x2880 and 1280-wide screenshots in dark and light into <outDir>/<label>-*.png. Facts go to <outDir>/<label>.json.
// Exit 0 when the harness ran to the end; the verdicts per fix are the `check` lines (they FAIL before the fixes, PASS after).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';
import { QUIET_WORK } from '../../packages/protocol/src/config.ts';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-working-'));
const LABEL = process.argv[3] ?? 'audit';
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-working-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_RAHUL_MS: '60000', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const facts = {};

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  const path = join(DIR, 'projects', 'videos');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id); // IDX-415: the sidebar lists open projects only
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const hostStatus = async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.status;
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`), 10000);
  await M.eval(`document.querySelector('[data-chat-row="${chat.id}"] button').click()`);
  await sleep(900);
  const setTheme = async (t) => { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(250); };
  const size = async (w, h) => { await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(400); };
  /** The facts a person can read: the live line, every step header, the header chips, the sidebar footer. */
  const read = () => M.eval(`(() => {
    const t = (e) => (e?.innerText ?? '').replace(/\\s+/g, ' ').trim();
    const live = document.querySelector('[data-testid=live-status]');
    return {
      live: live ? t(live) : null,
      work: t(document.querySelector('[data-work-label]')),
      steps: [...document.querySelectorAll('[data-tool-step]')].map((s) => ({ tool: s.getAttribute('data-tool-step'), status: s.getAttribute('data-status'), header: t(s.firstElementChild), summary: t(s.querySelector('[data-tool-summary]')), reason: t(s.querySelector('[data-failure-reason]')), open: s.querySelector('[aria-expanded]')?.getAttribute('aria-expanded'), detail: t(s.querySelector('[data-step-output]') ?? s.querySelector('[role=region], [data-steps] > div > div:nth-child(2)')).slice(0, 400), dupCmd: (t(s).match(/ffprobe -v error/g) ?? []).length })),
      chips: [...document.querySelectorAll('[data-testid=running-badge], [data-testid=checklist-chip], [data-testid=context-meter]')].map((c) => ({ id: c.getAttribute('data-testid'), text: t(c), title: c.getAttribute('aria-description') || c.getAttribute('title') || c.getAttribute('aria-label') })),
      bgStrip: !!document.querySelector('[data-testid=background-work]'),
      bgHeader: t(document.querySelector('[data-testid=background-work] [data-bg-header]')),
      bgRows: [...document.querySelectorAll('[data-testid=background-work] [data-bg-job]')].map(t),
      update: t(document.querySelector('[data-testid=update-progress]')) || null,
    };
  })()`);
  // IDX-661: a turn the agent narrates has one steps row per run between its sentences: open every one, not only the first.
  const expandAll = () => M.eval(`(() => { for (const l of document.querySelectorAll('[data-work-label]')) { const w = l.closest('button'); if (w && w.getAttribute('aria-expanded') === 'false') w.click(); } return true; })()`);
  // ticket 756: the list is folded. The click paints on the next frame, so the read happens after that.
  const openBg = () => M.eval(`document.querySelector('[data-testid=background-work] [data-bg-toggle][aria-expanded=false]')?.click()`);
  const openSteps = () => M.eval(`[...document.querySelectorAll('[data-tool-step]')].forEach((s) => { const b = s.querySelector('button[aria-expanded=false]'); if (b && !/^(Edit|Read)$/.test(s.getAttribute('data-tool-step'))) b.click(); })`);
  const shots = async (tag) => {
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      for (const [w, h, name] of [[5120, 2880, '5120'], [1280, 800, '1280']]) { await size(w, h); await M.shot(join(OUT, `${LABEL}-${tag}-${name}-${theme}.png`)); }
    }
    await setTheme('dark'); await size(1600, 1000);
  };

  await size(1600, 1000);
  await setTheme('dark');
  await M.eval(`(() => { const ta = document.querySelector('textarea, [contenteditable=true]'); ta?.focus(); })()`);
  await host.call('session.send', { id: chat.id, input: { text: '!rahul I have few videos in here, upload them and make proxies' } });
  await until('working', async () => (await hostStatus()) === 'working', 15000);
  // The open work fold names the running step. The status line stays off so it does not say the same sentence twice.
  const stepNamed = (r) => /Wait for the proxy encode to finish/.test(`${r.live ?? ''} ${r.steps.map((s) => `${s.header} ${s.summary ?? ''}`).join(' ')}`);
  await until('foreground wait', async () => stepNamed(await read()) ? true : null, 30000, 400);
  await expandAll();
  await sleep(500);
  // IDX-1247: a failed step's reason line shows only while the step is closed (open, the error is in its well once), so read it first.
  const closed = await read();
  await openSteps();
  await openBg();
  await sleep(400);
  facts.working = await read();
  log('working:', JSON.stringify(facts.working).slice(0, 900));
  await shots('working');
  const w = facts.working;
  const bashStep = w.steps.find((s) => s.tool === 'Bash');
  // IDX-1247 (lead review, 21 Nov): a step row is the verb and the command's first meaningful line in mono; the description Claude wrote is the
  // row's hover and the first line of its well ("# ..."), never the whole script in the header.
  check('1 Bash header is "Ran" and the command\'s first line; the description heads its well', !!bashStep && bashStep.header.startsWith(`${QUIET_WORK.stepVerb.Bash} cd ~/Movies/shoot`) && !/for f in/.test(bashStep.header) && /^# List videos and probe their specs/.test(bashStep.detail), { header: bashStep?.header, detail: bashStep?.detail.slice(0, 120) });
  check('1 the command is never printed twice in one step', !!bashStep && bashStep.dupCmd <= 1, bashStep?.dupCmd);
  const failedStep = closed.steps.find((s) => s.status === 'error' && s.tool === 'Bash');
  check('1 a failed step shows a one-line reason (what failed, not only exit 1)', !!failedStep && /Invalid data found/.test(failedStep.reason) && failedStep.reason.length < 160, failedStep?.reason || failedStep?.header);
  const retried = w.steps.find((s) => s.status === 'retried');
  check('1 a retried step says what was retried and why', !!retried && /Read/.test(`${retried.tool} ${retried.header}`) && /bogus|unexpected parameter/i.test(`${retried.header} ${retried.summary ?? ''} ${retried.detail}`), retried?.header);
  check('2 a Background work list names the upload and the encode while they run', w.bgStrip && w.bgRows.length === 2 && w.bgRows.some((r) => /Upload/.test(r)) && w.bgRows.some((r) => /Encode 720p/.test(r)), w.bgRows);
  check('2 the upload row carries its progress line', w.bgRows.some((r) => /15%/.test(r)), w.bgRows);
  // IDX-1247: the work line names the running step in words (the description); the step row itself shows its command (by design).
  check('3 the work line names the current work in words (the description), not a raw command', /Wait for the proxy encode to finish/.test(w.live ?? '') && !/pgrep|while /.test(w.live ?? ''), { live: w.live, steps: w.steps.map((s) => s.header) });
  // IDX-1517 (#1491): the one Background work block's header reads "Background work · 2 running ..." (count via backgroundCount).
  // IDX-632 (H2): one count in one set of words. The header chip shows only while the Background work list is out of view, and then says the same number.
  const runChip = (x) => x.chips.find((c) => c.id === 'running-badge');
  check('5 one running count: the Background work list says "2 running"; the header chip is hidden while the list is on screen, or says the same', /^Background work · 2 running\b/.test(w.bgHeader ?? '') && (!runChip(w) || (/^2 running$/.test(runChip(w).text) && /jobs and sub-agents/i.test(runChip(w).title ?? ''))), { bg: w.bgHeader, chips: w.chips });

  await until('settled', async () => (await hostStatus()) !== 'working', 90000);
  await hold('stays settled', async () => (await hostStatus()) !== 'working', 1200);
  await openBg();
  await sleep(200);
  facts.after = await read();
  log('after:', JSON.stringify(facts.after).slice(0, 600));
  await shots('after');
  const a = facts.after;
  check('5 after the turn no history chip ("Tasks · N" / "Finished · N"); a running chip, if shown, matches the list', !a.chips.some((c) => /^(Tasks|Finished) · /.test(c.text)) && (!runChip(a) || runChip(a).text === (a.bgHeader.match(/\d+ running/)?.[0] ?? '')), { bg: a.bgHeader, chips: a.chips });
  check('2 after the turn the still-running upload stays visible as background work', a.bgStrip && a.bgRows.some((r) => /Upload/.test(r)), a.bgRows);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, `${LABEL}.json`), JSON.stringify({ facts, checks: list }, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(process.exitCode || (passed === list.length && list.length > 0 ? 0 : 1)); // the exit code used to be 0 even when a check failed
