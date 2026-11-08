#!/usr/bin/env node
// Send / New chat latency check (IDX-663): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/send-latency-check.mjs [outDir] [--measure] [--cold=<ms>] [--realdb=<path to a COPY of idx.db>]
//
// A hidden scratch IDX Dev with the REAL chat drivers on fake CLIs (Claude SDK, Gemini ACP, Grok ACP, Cursor ACP and the
// Antigravity terminal fake). Every chat process is held for `--cold` ms before it answers (default 1500, about what a real
// CLI takes to start), so the waits a person feels are there. Times are taken INSIDE the page (performance.now()): from the
// key or click (a capture listener, before the app's own handler) to the moment the DOM shows the result (MutationObserver).
// Hidden windows do not paint on a schedule, so this is "on screen in the DOM", the closest a hidden run can get to a frame.
//   per CLI (Claude, Gemini, Grok, Cursor):
//     New chat (sidebar button, ⌘T, ⌘N) -> the empty New chat view
//     first send from a draft (Enter) -> the user's bubble        (+ when the host's own copy of it arrived)
//     send in a running chat -> the bubble
//     send in a stopped chat (its CLI must start again) -> the bubble
//   Antigravity: Open Antigravity -> the chat view (a "starting" state counts; the terminal itself comes after its CLI)
//   a send that the host refuses: the bubble stays with Retry, and Retry sends it
// `--measure` prints the table and exits 0 (for before/after numbers). Without it every first visual must be under
// SEND_LATENCY.firstVisualMs (median of the samples) and under 3x that for every single sample.
// `--realdb=<copy>`: also open the busiest chat of that database (the fake driver, so no CLI runs) and time opening it, a send
// and New chat there. Pass a COPY (sqlite3 -readonly <live> ".backup <copy>"); the copy is scrubbed of windows before use.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickProjectNewChat, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, settled as appSettled, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const MEASURE = args.includes('--measure');
const COLD = Number(flag('cold') ?? 1500);
const REALDB = flag('realdb');
const OUT = args[0] && !args[0].startsWith('--') ? args[0] : mkdtempSync(join(tmpdir(), 'idx-latency-'));
mkdirSync(OUT, { recursive: true });
const { list, check } = results();
const CONFIG = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import * as c from ${JSON.stringify(join(ROOT, 'packages/protocol/dist/config.js'))}; console.log(JSON.stringify({ latency: c.SEND_LATENCY ?? null, probeMs: c.MODELS?.probeTimeoutMs ?? null }));`], { encoding: 'utf8' }).trim() || '{}');
const LIMIT = CONFIG.latency?.firstVisualMs ?? 100;
// Startup probes (model lists, catalogs, usage) may take what the host allows them, and each fake holds `COLD` ms first.
const PROBE_MS = (CONFIG.probeMs ?? 20000) + COLD * 2;
const META = 4;
const table = [];

// ---------- in-page timer ----------
/** Arms a timer: t0 = the next keydown or click (capture phase, before the app sees it); t1 = the first DOM change after which `cond` holds. */
const arm = (M, cond) => M.eval(`(() => {
  const L = window.__lat = { t0: null, t1: null };
  const cond = () => { try { return !!(${cond}); } catch { return false; } };
  const start = () => { if (L.t0 === null) L.t0 = performance.now(); };
  window.addEventListener('keydown', start, { capture: true, once: true });
  window.addEventListener('click', start, { capture: true, once: true });
  const hit = () => { if (L.t0 !== null && L.t1 === null && cond()) { L.t1 = performance.now(); L.stop(); } };
  const obs = new MutationObserver(hit);
  obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  // A hidden, loaded window can deliver a burst of DOM changes before the condition holds and then go quiet: a light poll backs the observer up.
  const poll = setInterval(hit, 25);
  L.stop = () => { obs.disconnect(); clearInterval(poll); };
  L.origin = performance.timeOrigin;
  return true;
})()`);
const read = async (M, what, ms = 30000) => {
  try {
    // Wrapped: a sub-millisecond result rounds to 0, which `until` would read as "not yet" (the Antigravity starting state renders in the click itself).
    return (await until(what, () => M.eval(`window.__lat && window.__lat.t1 !== null ? { ms: Math.round(window.__lat.t1 - window.__lat.t0) } : null`), ms, 20)).ms;
  } catch { await M.eval('window.__lat?.stop?.()').catch(() => null); return null; }
};
const record = (cli, what, ms, extra = {}) => { table.push({ cli, what, ms, ...extra }); log('time', cli.padEnd(11), what.padEnd(28), ms === null ? 'never' : `${ms} ms`, Object.keys(extra).length ? JSON.stringify(extra) : ''); };

const bubbleWith = (token) => `[...document.querySelectorAll('[data-bubble]')].some((b) => b.innerText.includes(${JSON.stringify(token)}))`;
const hostBubbleWith = (token) => `[...document.querySelectorAll('[data-user-row] [data-bubble], [data-queued] [data-bubble]')].some((b) => b.innerText.includes(${JSON.stringify(token)}))`;
/** The empty New chat view of the project in front (or the no-project New chat page). */
const draftView = `(() => { const s = window.__idxTest.getState(); const ta = document.querySelector('[data-testid=composer-slot] textarea[aria-label=Message]');
  return s.view === 'chat' && (!s.activeProjectId || s.activeSessionByProject[s.activeProjectId] == null) && !!ta && !document.querySelector('main [data-bubble]'); })()`;
const noProjectDraft = `!!document.querySelector('[data-new-chat-page]') && !!document.querySelector('[data-testid=composer-slot] textarea[aria-label=Message]')`;

const key = async (M, k, code, vk, modifiers = 0) => {
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const enter = async (M) => {
  await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13 });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};
const type = async (M, text) => {
  await until('message box', () => M.eval(`(() => { const t = document.querySelector('[data-testid=composer-slot] textarea[aria-label=Message]'); if (!t || t.disabled) return false; t.focus(); return document.activeElement === t; })()`), 15000);
  await M.send('Input.insertText', { text });
  await until('text in the box', () => M.eval(`document.querySelector('[data-testid=composer-slot] textarea[aria-label=Message]')?.value.includes(${JSON.stringify(text)})`), 5000);
};
/** Times Enter -> the bubble; also when the host's own row arrived. */
async function timeSend(M, cli, what, token) {
  await type(M, token);
  await arm(M, bubbleWith(token));
  await M.eval(`(() => { const L = { t0: null, t1: null }; window.__hostLat = L; const go = () => { if (L.t0 === null) L.t0 = performance.now(); }; window.addEventListener('keydown', go, { capture: true, once: true });
    const obs = new MutationObserver(() => { if (L.t0 !== null && L.t1 === null && ${hostBubbleWith(token)}) { L.t1 = performance.now(); obs.disconnect(); } }); obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true }); })()`);
  await enter(M);
  const ms = await read(M, `${cli} ${what} bubble`);
  const host = await until(`${cli} ${what} host row`, () => M.eval(`window.__hostLat.t1 !== null ? { ms: Math.round(window.__hostLat.t1 - window.__hostLat.t0) } : null`), 30000, 20).then((r) => r.ms, () => null);
  record(cli, what, ms, { hostRow: host });
  return ms;
}

// ---------- fake CLIs (each chat process is held `COLD` ms, like a real CLI starting) ----------
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-latency-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const coldStart = `{ const a = process.argv.slice(2); const quick = a.includes('--version') || a.includes('-v') || a[0] === 'auth' || a[0] === 'status' || a[0] === 'models';
  const ms = Number(process.env.FAKE_COLD_START_MS || 0); if (!quick && ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }\n`;
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${coldStart}${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs');
install('gemini', 'fake-gemini-acp.mjs');
install('grok', 'fake-grok.mjs');
install('cursor-agent', 'fake-cursor-acp.mjs');
install('agy', 'fake-agy-terminal.mjs');
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}');
writeFileSync(join(DIR, 'grok-auth'), 'ok');
for (const f of ['claude', 'gemini', 'grok', 'cursor', 'agy']) writeFileSync(join(DIR, `fake-${f}.jsonl`), '');
writeFileSync(join(DIR, 'home', '.zprofile'), `export PATH="${BIN}:/usr/bin:/bin:/usr/sbin:/sbin"\n`);
const ENV = {
  IDX_FAKE_DRIVER: '0', FAKE_COLD_START_MS: String(COLD),
  IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'), IDX_AGY_PATH: join(BIN, 'agy'),
  GEMINI_API_KEY: 'fake-key-never-sent', GROK_HOME, FAKE_GROK_AUTH_FILE: join(DIR, 'grok-auth'), FAKE_CURSOR_HOME: join(DIR, 'cursor-home'),
  FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_GEMINI_LOG: join(DIR, 'fake-gemini.jsonl'), FAKE_GROK_LOG: join(DIR, 'fake-grok.jsonl'),
  FAKE_CURSOR_LOG: join(DIR, 'fake-cursor.jsonl'), FAKE_AGY_LOG: join(DIR, 'fake-agy.jsonl'), FAKE_CLI_MB: '20', IDX_EMPTY_CHAT_IDLE_MS: '600000',
};

let run;
let host;
const sessions = async () => (await host.call('session.list', {})).filter((s) => s.kind !== 'shell');
const settled = (id) => until(`${id} settled`, async () => { const s = (await host.call('session.list', {})).find((x) => x.id === id); return s && s.status !== 'working' && s.status !== 'needs_you' ? s : null; }, 30000);
const ready = (M) => until('window ready', () => M.eval(`!!window.idx && !!window.__idxTest && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 60000);

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await ready(M);
  const liveCli = () => { try { return execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(BIN)).length; } catch { return 0; } };
  const probeSeen = await until('a startup probe', () => liveCli() > 0 ? true : null, 2500).catch(() => false);
  const probeT0 = Date.now();
  if (probeSeen) await until('startup probes exited', () => liveCli() === 0 ? true : null, PROBE_MS);
  else await hold('no startup probe left', () => liveCli() === 0, 1500);
  log('startup probes', probeSeen ? `gone after ${Date.now() - probeT0} ms` : 'none seen');
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(project.id)})`);
  await until('alpha in front', () => M.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(project.id)}`), 10000);
  const profiles = await host.call('profile.list', {});
  const profileOf = (provider) => profiles.find((p) => p.provider === provider && !String(p.kind ?? '').startsWith('antigravity'));
  const clis = [['claude', profileOf('claude')], ['gemini', profileOf('gemini')], ['grok', profileOf('grok')], ['cursor', profileOf('cursor')]];

  let n = 0;
  for (const [cli, profile] of clis) {
    if (!profile) { check(`${cli}: an account to start with`, false, profiles.map((p) => p.id)); continue; }
    // New chat by the sidebar button
    await until('sidebar New chat', () => M.eval(`!!(document.querySelector('[data-new-chat-in="${project.id}"]') || document.querySelector('[data-row-new-chat]'))`), 10000).catch(() => M.eval(`[...document.querySelectorAll('button')].find((b) => /^Expand alpha$/.test(b.getAttribute('aria-label') || ''))?.click()`));
    await arm(M, draftView);
    await clickProjectNewChat(M, project.id);
    record(cli, 'New chat (sidebar button)', await read(M, 'new chat view'));
    await M.eval(`window.__idxTest.actions.setDraftProfile(${JSON.stringify(profile.id)})`);
    await until(`${cli} draft`, () => M.eval(`window.__idxTest.getState().draft.profileId === ${JSON.stringify(profile.id)}`), 5000);
    await sleep(400);
    const before = (await sessions()).map((s) => s.id);
    const firstMs = await timeSend(M, cli, 'first send (new chat)', `first-${cli}-${++n}`);
    const created = await until(`${cli} session`, async () => (await sessions()).find((s) => !before.includes(s.id)), 30000);
    await settled(created.id);
    await until(`${cli} reply`, () => M.eval(`document.querySelectorAll('main [data-answer], main [data-streaming]').length > 0`), 30000);
    const liveMs = await timeSend(M, cli, 'send (running chat)', `live-${cli}-${++n}`);
    await settled(created.id);
    // ⌘T (the composer has focus: a New chat draft in this project) and ⌘N (New chat with no project)
    await arm(M, draftView);
    await key(M, 't', 'KeyT', 84, META);
    record(cli, 'New chat (⌘T)', await read(M, '⌘T view'));
    await M.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(created.id)})`);
    await until('back in the chat', () => M.eval(bubbleWith(`live-${cli}-`)), 10000);
    await arm(M, noProjectDraft);
    await key(M, 'n', 'KeyN', 78, META);
    record(cli, 'New chat (⌘N)', await read(M, '⌘N view'));
    await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(project.id)})`);
    await M.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(created.id)})`);
    await until('back in the chat', () => M.eval(bubbleWith(`live-${cli}-`)), 10000);
    // a stopped chat: its CLI starts again on send
    await host.call('processes.stop', { sessionId: created.id });
    await until(`${cli} stopped`, async () => (await host.call('processes.list', {})).processes.every((p) => p.sessionId !== created.id), 15000);
    const resumeMs = await timeSend(M, cli, 'send (stopped chat)', `resume-${cli}-${++n}`);
    await settled(created.id);
    for (const [what, ms] of [['first send', firstMs], ['send in a running chat', liveMs], ['send in a stopped chat', resumeMs]]) {
      if (!MEASURE) check(`${cli}: ${what} shows the bubble in under ${LIMIT * 3} ms`, ms !== null && ms < LIMIT * 3, ms);
    }
  }

  // Antigravity: Open Antigravity -> the chat view
  const agy = profiles.find((p) => String(p.kind ?? '').startsWith('antigravity'));
  if (agy) {
    await clickProjectNewChat(M, project.id);
    await until('draft', () => M.eval(draftView), 10000);
    await M.eval(`window.__idxTest.actions.setDraftProfile(${JSON.stringify(agy.id)})`);
    await until('Open Antigravity', () => M.eval(`[...document.querySelectorAll('[data-testid=antigravity-start] button')].some((b) => b.innerText.trim() === 'Open Antigravity')`), 10000);
    await arm(M, `!!document.querySelector('[data-testid=antigravity-chat], [data-testid=antigravity-start][data-starting]')`);
    // The start time is taken in the same task as the click (no reliance on a listener seeing a synthetic click).
    const origin = await M.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=antigravity-start] button')].find((x) => x.innerText.trim() === 'Open Antigravity'); window.__lat.t0 = performance.now(); b.click(); return performance.timeOrigin; })()`);
    const agyMs = await read(M, 'antigravity view');
    const agyWhy = agyMs === null ? await M.eval(`({ reloaded: performance.timeOrigin !== ${origin}, lat: window.__lat ? { t0: window.__lat.t0, t1: window.__lat.t1 } : null, chat: !!document.querySelector('[data-testid=antigravity-chat]'), start: document.querySelector('[data-testid=antigravity-start]')?.outerHTML.slice(0, 300) ?? null })`).catch((e) => String(e)) : undefined;
    await arm(M, `!!document.querySelector('[data-testid=antigravity-chat] .xterm')`);
    const term = await until('agy terminal', () => M.eval(`!!document.querySelector('[data-testid=antigravity-chat] .xterm')`), 30000).then(() => true, () => false);
    record('antigravity', 'Open Antigravity -> view', agyMs, { terminal: term });
    if (!MEASURE) check(`antigravity: Open Antigravity shows the chat (or its starting state) in under ${LIMIT * 3} ms`, agyMs !== null && agyMs < LIMIT * 3, agyWhy ?? agyMs);
  }

  // A send the host refuses: the bubble stays with Retry; Retry sends it once the chat can take it.
  if (!MEASURE) {
    const claude = clis[0][1];
    const s = (await sessions()).find((x) => x.kind === 'claude');
    await host.call('session.archive', { id: s.id });
    await M.eval(`window.__idxTest.actions.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(s.id)})`);
    await sleep(500);
    await type(M, 'refused-once');
    await enter(M);
    const failed = await until('failed bubble', () => M.eval(`(() => { const o = [...document.querySelectorAll('[data-outgoing]')].find((e) => e.innerText.includes('refused-once')); return o && o.getAttribute('data-outgoing') === 'failed' ? { text: o.innerText, retry: !!o.querySelector('[data-outgoing-retry]') } : null; })()`), 15000).catch(() => null);
    check('a refused send keeps its bubble, says it was not sent and offers Retry', !!failed?.retry, failed);
    check('...and the text is not also put back in the message box (no double copy)', await M.eval(`!document.querySelector('[data-testid=composer-slot] textarea[aria-label=Message]')?.value.includes('refused-once')`));
    await host.call('session.unarchive', { id: s.id });
    await M.eval(`[...document.querySelectorAll('[data-outgoing] [data-outgoing-retry]')][0]?.click()`);
    const sent = await until('retried send', () => M.eval(`!document.querySelector('[data-outgoing]') && ${hostBubbleWith('refused-once')}`), 20000).catch(() => false);
    check('Retry sends it: the host row replaces the bubble, nothing left over', sent === true);
    void claude;
  }

  // ---------- his data shape: the busiest chat of a COPY of a real database (fake driver: no CLI) ----------
  if (REALDB) {
    await run.close();
    run = null;
    host.close();
    const RDIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-latency-realdb-')));
    mkdirSync(join(RDIR, 'data'), { recursive: true });
    copyFileSync(REALDB, join(RDIR, 'data', 'idx.db'));
    execFileSync('sqlite3', [join(RDIR, 'data', 'idx.db'), 'DELETE FROM windows; PRAGMA wal_checkpoint(TRUNCATE);']);
    const big = execFileSync('sqlite3', [join(RDIR, 'data', 'idx.db'), "select s.id, s.project_id, count(m.id) from sessions s join messages m on m.session_id = s.id where s.archived = 0 group by s.id order by count(m.id) desc limit 1;"], { encoding: 'utf8' }).trim().split('|');
    const rports = await livePorts(['cdp', 'inspector']);
    run = await launch(RDIR, rports, { IDX_FAKE_DRIVER: '1' });
    host = await hostRpc(RDIR);
    const w = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
    const R = await rendererFor(rports, w.id, 60000);
    await ready(R);
    const [sid, pid, count] = big;
    await openProject(R, pid);
    await R.eval(`window.__idxTest.actions.openProject(${JSON.stringify(pid)})`);
    await arm(R, `document.querySelectorAll('main [data-bubble], main [data-answer]').length > 0`);
    await R.eval(`window.dispatchEvent(new MouseEvent('click')); window.__idxTest.actions.selectSession(${JSON.stringify(pid)}, ${JSON.stringify(sid)})`);
    record('real data', `open chat (${count} msgs)`, await read(R, 'big chat open', 60000));
    const bubbles = () => R.eval(`document.querySelectorAll('main [data-bubble], main [data-answer]').length`);
    let mounted = await bubbles();
    await hold('big chat stopped mounting', async () => (await bubbles()) === mounted, 1500);
    for (let i = 0; i < 3; i++) {
      await timeSend(R, 'real data', `send in big chat #${i + 1}`, `big-${i}`);
      mounted = await bubbles();
      await hold('chat calm before the next timed send', async () => (await bubbles()) === mounted, 1500);
    }
    await arm(R, draftView);
    await key(R, 't', 'KeyT', 84, META);
    record('real data', 'New chat (⌘T)', await read(R, 'real ⌘T'));
    await R.shot(join(OUT, 'realdb-final.png')).catch(() => null);
    await run.close();
    run = null;
    killLeftovers(RDIR);
  }
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close().catch(() => {});
  await appSettled(run);
  const left = killLeftovers(DIR);
  check('quit: no fake CLI left running', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  const firsts = table.filter((r) => r.ms !== null && r.cli !== 'real data').map((r) => r.ms).sort((a, b) => a - b);
  const median = firsts.length ? firsts[Math.floor(firsts.length / 2)] : null;
  log(`cold start ${COLD} ms; median first visual ${median} ms over ${firsts.length} samples (target ${LIMIT} ms)`);
  if (!MEASURE) check(`median first visual under ${LIMIT} ms`, median !== null && median < LIMIT, { median, samples: firsts });
  console.log(JSON.stringify(table));
  writeFileSync(join(OUT, 'send-latency.json'), JSON.stringify({ cold: COLD, limit: LIMIT, table, list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
