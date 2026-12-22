#!/usr/bin/env node
// Live status line check (ticket 347): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
//
//   pnpm build && pnpm live:status [outDir]
//
// The main thread must never feel stuck, and its status must never lie. The fake CLI runs a slow tool, three parallel sub-agents, a
// background shell that outlives the turn and a tool that stays silent for 100 s. Every 400 ms the window's status line (the host's own
// status beside it) is sampled:
//   1. a slow tool: the line names it in words (the description, "long step"; ticket 394). ticket 755: it does not repeat the chat clock. The line is there exactly while the host says
//      working (idle: no line; the only tolerated difference is the one sample either side of a change);
//   2. parallel sub-agents: three chips appear in start order within seconds, each with its own progress line; the line says Waiting for
//      3 agents, then 2, then 1, and goes when the turn ends;
//   3. a background task after the turn: the chat is idle, the Background work list (ticket 393) says 1 job is running, and it goes when the task ends;
//   4. a message queued during a turn shows its own "Queued · …" line and is not counted again on the status line (IDX-839);
//   6. (IDX-400) Labs Follow mode on: the running block opens by itself, at most one step open, a wheel pauses it.
//   7. (IDX-1870) a window reload mid-command: the running step stays, no "No answer yet" card past the silence limit, nothing doubled.
//   5. an agent silent for 100 s with no tool open: after 30 s "quiet", after 90 s "No activity for 1m …" with Keep waiting / Stop / Diagnostics; Stop (a silent running command keeps its running words)
//      stops the turn and the line goes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIVE_STATUS, NO_ANSWER, QUEUED_WORD } from '../../packages/protocol/src/config.ts';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts, revealChatRow } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-status-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-status-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_TOOL_MS: '8000', FAKE_BG_MS: '9000', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  // ticket 1877: sections 1 to 7 describe the screen with Calmer screen off. Section 8 switches it on.
  await host.call('labs.set', { id: 'ui.calm-screen', state: 'off' });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const chat = () => host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const send = (s, text, delivery) => host.call('session.send', { id: s.id, input: { text, ...(delivery ? { delivery } : {}) } });
  const hostStatus = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  // The sidebar lists only the newest few chats per project; revealChatRow falls back to the store's own openChat for an older one.
  const openChat = async (id) => { await revealChatRow(M, id); await until('chat open', async () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`), 15000, 100); };
  const line = () => M.eval(`(() => { const l = document.querySelector('[data-testid=live-status]'); return l ? { text: l.querySelector('[data-live-text]')?.textContent ?? '', all: l.innerText, quiet: l.getAttribute('data-quiet'), kind: l.getAttribute('data-kind'), stop: !!([...l.querySelectorAll('button')].find((b) => /Stop/.test(b.innerText))), spoken: l.querySelector('[role=status]')?.textContent ?? '' } : null; })()`);
  const chips = () => M.eval(`[...document.querySelectorAll('[data-run-row]')].map((c) => ({ text: c.innerText.replace(/\\s+/g, ' '), live: c.querySelector('[data-run-line]')?.textContent ?? null }))`);
  /** Samples the window and the host together until `done()` or the time is up. */
  async function watch(s, done, ms, extra) {
    const samples = [];
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const [l, st] = await Promise.all([line(), hostStatus(s)]);
      samples.push({ t: Date.now() - t0, line: l, status: st, ...(extra ? { extra: await extra() } : {}) });
      if (await done(samples.at(-1))) break;
      await sleep(400);
    }
    return samples;
  }
  /** A line shown while the host says idle is a lie. A missing line while working is the open work fold naming the step (ticket 793), not a lie. */
  const wrong = (y) => (y.line?.kind === 'background' ? false : y.line !== null && !['working', 'needs_you'].includes(y.status));
  const lies = (samples) => samples.filter((x, i) => wrong(x) && samples[i + 1] && wrong(samples[i + 1]));

  // ---------- 1. a slow tool ----------
  const a = await chat();
  await openChat(a.id);
  await send(a, '!long slow step');
  const s1 = await watch(a, async (x) => x.status !== 'working' && x.t > 3000, 30000, () => M.eval(`(/long step/.test(document.querySelector('[role=log]')?.innerText ?? ''))`));
  const tool = s1.filter((x) => x.line?.kind === 'tool');
  const foldText = await M.eval(`document.querySelector('[role=log]')?.innerText ?? ''`);
  // Ticket 793: an open work fold already names the step, so the status line stays away. Ticket 755: wherever the step is said, it is the words, not the chat clock.
  // #1144 (IDX-1247): the open work fold names the step, so the line then says "Working · 1s" (the word, then the step's own clock); with no fold open it is "long step · 1s". It must not be only a clock.
  check('1 slow tool: the step is named in words (the open fold, or the status line) and the status line does not repeat the chat clock (tickets 755, 793)', /long step/.test(foldText) && tool.every((t) => (/^long step\b/.test(t.line.text) || t.line.text.startsWith(`${LIVE_STATUS.copy.working} · `)) && !/^\d+s$/.test(t.line.text.trim())), { samples: tool.length, line: tool[2]?.line });
  const sent = s1.find((x) => x.extra === true || x.line?.kind === 'sent' || x.line?.kind === 'tool');
  check('1 slow tool: a line is on screen from the first samples after Send (never a blank wait)', !!sent && sent.t < 2500, { t: sent?.t, via: sent?.line?.kind ?? (sent?.extra ? 'fold' : null) });
  await until('settled', async () => (await hostStatus(a)) !== 'working', 20000);
  await until('status line gone', async () => (await line()) === null ? true : null, 4000);
  check('1 the line is gone when the chat is idle, and was never shown while idle', (await line()) === null && lies(s1).length === 0, lies(s1).slice(0, 2));
  await M.shot(join(OUT, 'slow-tool.png'));

  // ---------- 4 (while a turn runs): a queued message ----------
  const q = await chat();
  await openChat(q.id);
  await send(q, '!long queue me');
  await until('working', async () => (await hostStatus(q)) === 'working', 10000);
  await send(q, 'also add tests', 'queue');
  const qline = await until('queued line', () => M.eval(`document.querySelector('[data-queued-state]')?.innerText ?? null`), 8000).catch(() => null);
  check('4 a queued message has its own "Queued" line (#1144: the running step is the status line), and the status line does not count it again', (qline ?? '').startsWith(QUEUED_WORD) && !/message queued/.test((await line())?.text ?? ''), { qline, line: await line() });
  await until('settled', async () => (await hostStatus(q)) !== 'working', 30000);

  // ---------- 2. parallel sub-agents ----------
  const g = await chat();
  await openChat(g.id);
  await send(g, '!agents go');
  const s2 = await watch(g, async (x) => x.status !== 'working' && x.t > 4000, 40000, async () => { const r = await chips(); r.statusLabel = await M.eval(`document.querySelector('[data-testid=status-line]')?.getAttribute('aria-label') ?? ''`); return r; });
  const firstChips = s2.find((x) => x.extra?.length === 3);
  check('2 three sub-agent chips show within seconds of starting, in start order', !!firstChips && firstChips.t < 4000 && ['one', 'two', 'three'].every((n, i) => new RegExp(`Agent ${n}`).test(firstChips.extra[i].text)), firstChips?.extra);
  check('2 each running chip carries its own progress line', s2.some((x) => x.extra?.length === 3 && x.extra.every((c, i) => c.live === `Checking part ${['one', 'two', 'three'][i]}`)), s2.find((x) => x.extra?.length === 3 && x.extra[0].live)?.extra);
  // IDX-1599 (#1573): the live line says "Working" for sub-agents; the count lives in the ONE status line above the message box ("3 helpers working"), which must count down.
  const words = [...new Set(s2.map((x) => x.extra?.statusLabel ?? '').filter(Boolean).map((t) => t.split(' \u00b7 ')[0]))];
  const agentLine = s2.find((x) => x.line?.kind === 'agents')?.line;
  check('2 the one status line counts down: 3 helpers working, 2 helpers, 1 helper; the live line itself says Working', words.join('|').includes('3 helpers working') && words.join('|').includes('2 helpers working') && /1 helper working/.test(words.join('|')) && agentLine?.text.startsWith(LIVE_STATUS.copy.working), { words, agentLine });
  await until('settled', async () => (await hostStatus(g)) !== 'working', 20000);
  await until('agent line gone', async () => (await line()) === null ? true : null, 4000);
  check('2 the line is gone when the turn ends, and never showed while idle', (await line()) === null && lies(s2).length === 0, lies(s2).slice(0, 2));
  await M.shot(join(OUT, 'parallel-agents.png'));

  // ---------- 3. a background task after the turn (ticket 393: the job's own place says it, the live line no longer repeats it) ----------
  // ticket 1796: the job is the header chip "1 job" (Calmer screen off) or a row of the At a glance card (on). The status line above the box speaks of helpers only.
  const jobPlace = (calm) => M.eval(calm
    ? `(() => { const r = [...document.querySelectorAll('[aria-label="At a glance"] [data-facts-running]')]; return r.length ? { count: r.length, text: r.map((x) => x.innerText.replace(/\\s+/g, ' ')).join(' | ') } : null; })()`
    : `(() => { const c = document.querySelector('[data-testid=jobs-chip]'); return c ? { count: Number(/^(\\d+)/.exec(c.innerText.trim())?.[1] ?? 0), text: c.getAttribute('aria-label') ?? '' } : null; })()`);
  const statusLineText = () => M.eval(`document.querySelector('[data-testid=status-line]')?.innerText ?? ''`);
  async function backgroundJob(n, calm) {
    const bgw = await chat();
    await openChat(bgw.id);
    await send(bgw, '!bg start');
    const s3 = await watch(bgw, async (x) => x.status !== 'working' && x.extra.job !== null && x.t > 1500, 30000, async () => ({ job: await jobPlace(calm), status: await statusLineText() }));
    const last = s3.at(-1);
    const where = calm ? 'the card lists' : 'the header chip counts';
    check(`${n} after the turn the chat is idle and ${where} the one background job, by its short name`, ['idle', 'done'].includes(last.status) && last.extra.job?.count === 1 && /Dev server/.test(last.extra.job.text), last);
    check(`${n} the status line above the box and the live line do not repeat it`, s3.every((x) => !/background job/.test(x.extra.status) && (x.line === null || x.line.kind !== 'background')), s3.find((x) => /background job/.test(x.extra.status) || x.line?.kind === 'background'));
    if (!calm) {
      await M.eval(`document.querySelector('[data-testid=jobs-chip]')?.click()`);
      await until('work list open', () => M.eval(`!!document.querySelector('[data-bg-region]')`), 8000).catch(() => undefined);
      const opened = await M.eval(`document.querySelector('[data-bg-region]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
      // ticket 884: a dev server row shows a short plain name; the full command is in the hover.
      const hoverFull = await M.eval(`[...document.querySelectorAll('[data-bg-region] [title], [data-bg-region] [aria-description]')].some((e) => /npm run dev/.test(e.getAttribute('title') || e.getAttribute('aria-description') || ''))`);
      check(`${n} a click on the chip opens the Work list with the short job name, the command in its hover`, /Dev server/.test(opened) && hoverFull, { opened, hoverFull });
    }
    await until('background task ended', async () => (await jobPlace(calm)) === null ? true : null, 20000).catch(() => undefined);
    check(`${n} the job goes when the task ends`, (await jobPlace(calm)) === null && (await line()) === null, await jobPlace(calm));
  }

  // ---------- 5. silent for 100 s ----------
  // ticket 1656: a running command that prints nothing is running work, never "No activity". The hints are for an agent silent with no tool open.
  async function silence(n) {
    const busy = await chat();
    await openChat(busy.id);
    await send(busy, '!long:130000 busy command');
    const z = await chat();
    await openChat(z.id);
    await send(z, '!silent:100000');
    const s5 = await watch(z, async (x) => x.line?.quiet === 'quiet', 120000);
    const age = s5.find((x) => x.line?.quiet === 'age');
    const quiet = s5.at(-1);
    // The quiet mark is "quiet Ns" after the step clock, from 30 s of silence.
    check(`${n} after ~30 s of silence the line says "quiet"`, !!age && /\bquiet\b/.test(age.line.all) && /^Working/.test(age.line.all) && age.t > 27000 && age.t < 37000, age?.line);
    check(`${n} after 90 s: "No activity for 1m …", with Stop beside it (ticket 839: plus Keep waiting and Diagnostics)`, quiet.line?.quiet === 'quiet' && /No activity for 1m \d+s/.test(quiet.line.all) && /Keep waiting/.test(quiet.line.all) && quiet.line.stop && quiet.t > 88000 && quiet.t < 100000, quiet.line);
    check(`${n} the words a screen reader hears name the step, not the clock`, /^Working/.test(quiet.line?.spoken ?? '') && !/\d+s/.test((quiet.line?.spoken ?? '').split('. ')[0]), quiet.line?.spoken);
    await M.shot(join(OUT, `no-output-${n}.png`));
    // ticket 1872: beside the stalled line the running turn's step toggle (calmer screen) keeps its whole words.
    const cut = await M.eval(`(() => { const l = document.querySelector('[data-turn-fold=live] [data-work-label]'); return l ? l.scrollWidth - l.clientWidth : 0; })()`);
    check(`${n} the step count beside the stalled line is not squeezed`, cut <= 1, { cut });
    await M.eval(`[...document.querySelectorAll('[data-testid=live-status] button')].find((b) => /Stop/.test(b.innerText))?.click()`);
    await until('stopped', async () => (await hostStatus(z)) !== 'working', 15000);
    await until('stopped line gone', async () => (await line()) === null ? true : null, 4000);
    check(`${n} Stop stops the turn and the line goes`, (await line()) === null);
    await openChat(busy.id);
    const running = await until('busy line', line, 8000).catch(() => null);
    check(`${n} a command silent just as long keeps its running words, never "No activity" (ticket 1656)`, running?.kind === 'tool' && running.quiet === 'none' && !/No activity|quiet/.test(running.all), running);
    await M.eval(`[...document.querySelectorAll('[data-testid=live-status] button')].find((b) => /Stop/.test(b.innerText))?.click()`);
    await host.call('session.interrupt', { id: busy.id }).catch(() => undefined);
    await until('busy stopped', async () => (await hostStatus(busy)) !== 'working', 20000);
  }

  await backgroundJob('3', false);
  await silence('5');

  // ---------- 6. Follow mode (IDX-400, Labs chats.follow-mode) — written without a Mac run; first run on the Mac may need selector tweaks ----------
  await host.call('labs.set', { id: 'chats.follow-mode', state: 'on' });
  const f = await chat();
  await openChat(f.id);
  await send(f, '!long:20000 follow');
  const workOpen = () => M.eval(`(() => { const b = [...document.querySelectorAll('[data-work-label]')].map((l) => l.closest('button')).at(-1); return b ? b.getAttribute('aria-expanded') : null; })()`);
  // IDX-1433: `followWorkDefault` (chat/follow.ts) now keeps the running block FOLDED: the running turn has one sign, the line at the foot, so the block no longer opens by itself.
  await until('running block drawn', async () => (await workOpen()) !== null, 15000).catch(() => {});
  check('6 follow on: the running work block stays folded (the single running line is its sign)', (await workOpen()) === 'false', await workOpen());
  const stepStates = () => M.eval(`[...document.querySelectorAll('[data-tool-step]')].map((d) => d.querySelector('button')?.getAttribute('aria-expanded'))`);
  const during = await stepStates();
  check('6 follow on: at most one step is open while it runs', during.filter((x) => x === 'true').length <= 1, during);
  await M.eval(`document.querySelector('[role=log]')?.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))`);
  await M.eval(`[...document.querySelectorAll('[data-testid=live-status] button')].find((b) => /Stop/.test(b.innerText))?.click()`);
  await until('follow turn stopped', async () => (await hostStatus(f)) !== 'working', 30000);
  await host.call('labs.set', { id: 'chats.follow-mode', state: 'off' });

  // ---------- 7. a window reload in the middle of a command (IDX-1870) ----------
  const r = await chat();
  await openChat(r.id);
  const sentAt = Date.now();
  await send(r, '!long:110000 reload me');
  const logText = () => M.eval(`document.querySelector('[role=log]')?.innerText ?? ''`);
  const stepShown = async () => /long step/i.test(`${await logText()} ${(await line())?.all ?? ''}`);
  await until('step on screen', stepShown, 20000);
  await M.eval(`window.__beforeReload = true; location.reload()`);
  await until('window ready again', () => M.eval(`!window.__beforeReload && !!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 20000);
  await openChat(r.id);
  await until('chat loaded', async () => /reload me/.test(await logText()), 15000);
  check('7 after a reload mid-command the running step is still on screen, not "waiting for the model"', await until('step again', stepShown, 8000).then(() => true, () => false) && (await line())?.kind !== 'sent', { line: await line() });
  const pastSilence = NO_ANSWER.silentMs + NO_ANSWER.tickMs + 2000;
  await until('past the silence limit', () => Date.now() - sentAt > pastSilence, pastSilence + 5000, 500);
  check('7 past the silence limit there is no "No answer yet" card', (await hostStatus(r)) === 'working' && (await M.eval(`!document.querySelector('[data-testid=no-answer]')`)) && (await stepShown()));
  await M.shot(join(OUT, 'reload-mid-command.png'));
  await until('reload turn done', async () => (await hostStatus(r)) !== 'working', 60000);
  await until('final text', async () => /mid-turn/.test(await logText()), 8000).catch(() => undefined);
  check('7 the step and its text are on screen once after the turn', ((await logText()).match(/Running the long step\./g) ?? []).length <= 1 && /mid-turn/.test(await logText()));

  // ---------- 8. ticket 1877: Calmer screen. A running reply does not fold; the card names the helpers; the reply closes to one line when it ends. ----------
  await host.call('labs.set', { id: 'ui.calm-screen', state: 'on' });
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1920,height:1100})`);
  const calmChat = await chat();
  await openChat(calmChat.id);
  await send(calmChat, '!agents go');
  const calmProbe = () => M.eval(`({ done: document.querySelectorAll('[role=log] [data-turn-fold=done]').length, helpers: document.querySelectorAll('[aria-label="At a glance"] [data-facts-running]').length, chips: document.querySelectorAll('[role=log] [data-run-row]').length, agentsDone: document.querySelectorAll('[role=log] [data-agents-done-fold]').length })`);
  const s8 = await watch(calmChat, async (x) => x.status !== 'working' && x.t > 4000, 40000, calmProbe);
  const working = s8.filter((x) => x.status === 'working');
  check('8 calm screen: nothing folds while the chat works', working.length > 2 && working.every((x) => x.extra.done === 0), working.find((x) => x.extra.done > 0)?.extra);
  check('8 calm screen: the card lists the three running helpers and the thread does not repeat them', working.some((x) => x.extra.helpers === 3 && x.extra.chips === 0), working.map((x) => x.extra).slice(0, 6));
  // A reply that only started helpers has no steps of its own: the finished helpers are the one closed row, as before.
  await until('calm rows', async () => (await calmProbe()).agentsDone === 1 ? true : null, 10000).catch(() => undefined);
  check('8 calm screen: the finished helpers are one closed row and the card lists nothing running', (await calmProbe()).agentsDone === 1 && (await calmProbe()).helpers === 0, await calmProbe());
  await M.shot(join(OUT, 'calm-finished.png'));
  // Sections 1 and 7 on the calmer screen: the running step is named, and still is after a window reload.
  const step = await chat();
  await openChat(step.id);
  await send(step, '!long:20000 named step');
  const named = () => M.eval(`/long step/i.test((document.querySelector('[role=log]')?.innerText ?? '') + (document.querySelector('[data-testid=live-status]')?.innerText ?? ''))`);
  check('8 calm screen (1): a running step is named in words while it runs', await until('step named', named, 8000).then(() => true, () => false), await line());
  await M.eval(`window.__beforeReload = true; location.reload()`);
  await until('window ready again', () => M.eval(`!window.__beforeReload && !!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 20000);
  await openChat(step.id);
  check('8 calm screen (7): after a reload mid-command the running step is still on screen', await until('step again', async () => (await named()) && (await line())?.kind !== 'sent', 8000).then(() => true, () => false), await line());
  await host.call('session.interrupt', { id: step.id });
  await until('step stopped', async () => (await hostStatus(step)) !== 'working', 20000);
  await backgroundJob('8 calm screen (3)', true);
  await silence('8 calm screen (5)');
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'status-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
